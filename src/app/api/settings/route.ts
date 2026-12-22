import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgency } from "@/lib/agency";
import { getSessionUser, isAdmin, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { optionalEnum, bounded, parseFlexibleDate } from "@/lib/validate";
import { transaction, createOpeningTx, OPENING_REF_TYPE } from "@/lib/treasury";
import { ACCOUNT_TYPES } from "@/lib/constants";

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

async function requireAdmin(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isAdmin(user.role)) {
    return NextResponse.json({ error: "Action réservée aux administrateurs" }, { status: 403 });
  }
  return null;
}

export async function GET() {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const sessionUser = await getSessionUser();
    const agency = await getAgency();
    const admin = sessionUser ? isAdmin(sessionUser.role) : false;
    // Liste des utilisateurs (emails) : réservée aux administrateurs —
    // un MANAGER/ACCOUNTANT n'en a pas besoin et ne doit pas la lire.
    const [taxes, fxRates, accounts, users] = await Promise.all([
      db.tax.findMany({ where: { agencyId: agency.id }, orderBy: { name: "asc" } }),
      db.fxRate.findMany({ where: { agencyId: agency.id }, orderBy: { code: "asc" } }),
      db.account.findMany({ where: { agencyId: agency.id }, orderBy: { name: "asc" } }),
      admin
        ? db.user.findMany({
            where: { agencyId: agency.id },
            select: { id: true, name: true, email: true, role: true, active: true, createdAt: true },
            orderBy: { name: "asc" },
          })
        : Promise.resolve([]),
    ]);
    return NextResponse.json({
      agency: {
        id: agency.id, name: agency.name, monogram: agency.monogram,
        accentColor: agency.accentColor, currency: agency.currency,
        address: agency.address, phone: agency.phone, email: agency.email,
        legalMentions: agency.legalMentions, invoicePrefix: agency.invoicePrefix,
        receiptPrefix: agency.receiptPrefix,
        invoiceCounter: agency.invoiceCounter,
        auditRetentionDays: agency.auditRetentionDays,
        lockedUntil: agency.lockedUntil ? agency.lockedUntil.toISOString() : null,
      },
      taxes, fxRates, accounts, users,
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const guard = await requireAdmin();
    if (guard) return guard;

    const agency = await getAgency();
    const body = await req.json();
    const data: Record<string, unknown> = {};

    // Identité : valeurs bornées et formatées (monogramme, préfixes, couleur, devise)
    const name = bounded(body.name, 200);
    if (name) data.name = name;
    if (body.monogram !== undefined) {
      const monogram = String(body.monogram ?? "").trim();
      if (monogram && !/^[A-Za-z0-9]{1,3}$/.test(monogram)) {
        throw new BusinessError("Monogramme invalide (1 à 3 lettres ou chiffres)");
      }
      data.monogram = monogram || agency.monogram;
    }
    if (body.accentColor !== undefined) {
      const color = String(body.accentColor ?? "").trim();
      if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) {
        throw new BusinessError("Couleur d'accent invalide (format #RRGGBB attendu)");
      }
      data.accentColor = color || agency.accentColor;
    }
    if (body.currency !== undefined) {
      const currency = String(body.currency ?? "").trim().toUpperCase();
      if (currency && !/^[A-Z]{3}$/.test(currency)) {
        throw new BusinessError("Devise invalide (code à 3 lettres, ex. GNF)");
      }
      data.currency = currency || agency.currency;
    }
    if (body.invoicePrefix !== undefined) {
      const prefix = String(body.invoicePrefix ?? "").trim();
      if (prefix && !/^[A-Za-z0-9]{1,5}$/.test(prefix)) {
        throw new BusinessError("Préfixe de facture invalide (1 à 5 caractères alphanumériques)");
      }
      data.invoicePrefix = prefix || agency.invoicePrefix;
    }
    if (body.receiptPrefix !== undefined) {
      const prefix = String(body.receiptPrefix ?? "").trim();
      if (prefix && !/^[A-Za-z0-9]{1,5}$/.test(prefix)) {
        throw new BusinessError("Préfixe de quittance invalide (1 à 5 caractères alphanumériques)");
      }
      data.receiptPrefix = prefix || agency.receiptPrefix;
    }
    for (const [f, max] of [["address", 300], ["phone", 40], ["email", 200], ["legalMentions", 2000]] as const) {
      if (body[f] !== undefined) data[f] = bounded(body[f], max);
    }
    // Verrouillage de période : ISO string ou null (lévation du verrou)
    if (body.lockedUntil !== undefined) {
      if (body.lockedUntil === null || body.lockedUntil === "") {
        await db.agency.update({ where: { id: agency.id }, data: { lockedUntil: null } });
        await writeAudit(db, {
          action: "LOCK",
          entity: "Agency",
          entityId: agency.id,
          label: "Verrouillage levé",
        });
      } else {
        // parseFlexibleDate : « 2026-03-01 » est interprété en heure locale,
        // pas en minuit UTC (le verrou s'appliquerait un jour trop tôt)
        const locked = parseFlexibleDate(body.lockedUntil);
        if (!locked) {
          return NextResponse.json({ error: "Date de verrouillage invalide" }, { status: 400 });
        }
        await db.agency.update({ where: { id: agency.id }, data: { lockedUntil: locked } });
        await writeAudit(db, {
          action: "LOCK",
          entity: "Agency",
          entityId: agency.id,
          label: `Période verrouillée jusqu'au ${locked.toLocaleDateString("fr-FR")}`,
        });
      }
    }
    // Compteur de numérotation (recalage administrateur — prochain numéro émis)
    if (body.invoiceCounter !== undefined) {
      const counter = Number(body.invoiceCounter);
      if (!Number.isInteger(counter) || counter < 0 || counter > 999_999) {
        return NextResponse.json({ error: "Compteur invalide (entier 0–999 999)" }, { status: 400 });
      }
      if (counter !== agency.invoiceCounter) {
        await db.agency.update({ where: { id: agency.id }, data: { invoiceCounter: counter } });
        await writeAudit(db, {
          action: "UPDATE",
          entity: "Agency",
          entityId: agency.id,
          label: `Compteur de numérotation recalé : ${agency.invoiceCounter} → ${counter}`,
        });
      }
    }
    // Rétention du journal d'audit (jours, 0 = jamais purgé automatiquement)
    if (body.auditRetentionDays !== undefined) {
      const days = Number(body.auditRetentionDays);
      if (!Number.isInteger(days) || days < 0 || days > 3650) {
        return NextResponse.json({ error: "Rétention invalide (0–3650 jours)" }, { status: 400 });
      }
      if (days !== agency.auditRetentionDays) {
        await db.agency.update({ where: { id: agency.id }, data: { auditRetentionDays: days } });
        await writeAudit(db, {
          action: "UPDATE",
          entity: "Agency",
          entityId: agency.id,
          label: `Rétention du journal d'audit : ${days === 0 ? "sans purge automatique" : `${days} jours`}`,
        });
      }
    }
    if (Object.keys(data).length > 0) {
      await db.agency.update({ where: { id: agency.id }, data: data as never });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}

/** Créations paramétrage : { kind: "tax" | "fx" | "account", ... } */
export async function POST(req: NextRequest) {
  try {
    const guard = await requireAdmin();
    if (guard) return guard;

    const agency = await getAgency();
    const body = await req.json();
    if (body.kind === "tax") {
      const tax = await db.tax.create({
        data: {
          agencyId: agency.id, name: String(body.name || "Nouvelle taxe"),
          rate: Number(body.rate) || 0, appliesTo: body.appliesTo || "RENT",
          active: body.active ?? false,
        },
      });
      return NextResponse.json({ id: tax.id }, { status: 201 });
    }
    if (body.kind === "fx") {
      const code = String(body.code || "").toUpperCase().slice(0, 3);
      if (!code) return NextResponse.json({ error: "Code devise requis" }, { status: 400 });
      const existing = await db.fxRate.findFirst({ where: { agencyId: agency.id, code } });
      if (existing) {
        await db.fxRate.update({ where: { id: existing.id }, data: { rate: Number(body.rate) || existing.rate } });
        return NextResponse.json({ id: existing.id });
      }
      const fx = await db.fxRate.create({
        data: { agencyId: agency.id, code, rate: Number(body.rate) || 1 },
      });
      return NextResponse.json({ id: fx.id }, { status: 201 });
    }
    if (body.kind === "account") {
      const name = bounded(body.name, 200) || "Nouveau compte";
      const type = optionalEnum(ACCOUNT_TYPES, body.type, "Type de compte") ?? "CASH";
      const balance = Number(body.balance) || 0;
      if (!Number.isFinite(balance)) {
        return NextResponse.json({ error: "Solde invalide" }, { status: 400 });
      }
      // Solde d'ouverture matérialisé en Tx (invariant solde = Σ mouvements)
      const account = await transaction(db, async (tx) => {
        const created = await tx.account.create({
          data: { agencyId: agency.id, name, type, balance },
        });
        if (balance !== 0) {
          await createOpeningTx(tx, { agencyId: agency.id, accountId: created.id, balance });
        }
        return created;
      });
      return NextResponse.json({ id: account.id }, { status: 201 });
    }
    return NextResponse.json({ error: "Type inconnu" }, { status: 400 });
  } catch (e) {
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const guard = await requireAdmin();
    if (guard) return guard;

    const agency = await getAgency();
    const body = await req.json();
    if (body.kind === "tax" && body.id) {
      await db.tax.updateMany({
        where: { id: body.id, agencyId: agency.id },
        data: { active: !!body.active },
      });
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Type inconnu" }, { status: 400 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const guard = await requireAdmin();
    if (guard) return guard;

    const agency = await getAgency();
    const sp = req.nextUrl.searchParams;
    const kind = sp.get("kind");
    const id = sp.get("id");
    if (!id) return NextResponse.json({ error: "id requis" }, { status: 400 });
    if (kind === "tax") await db.tax.deleteMany({ where: { id, agencyId: agency.id } });
    else if (kind === "fx") await db.fxRate.deleteMany({ where: { id, agencyId: agency.id } });
    else if (kind === "account") {
      // Un compte avec des mouvements réels ne peut pas être supprimé.
      // Les Tx de solde d'ouverture (OPENING) sont supprimés avec lui.
      await transaction(db, async (tx) => {
        await tx.tx.deleteMany({
          where: { accountId: id, agencyId: agency.id, refType: OPENING_REF_TYPE },
        });
        const remaining = await tx.tx.count({ where: { accountId: id, agencyId: agency.id } });
        if (remaining > 0) {
          throw new BusinessError(
            `Ce compte porte ${remaining} mouvement(s) — supprimez ou réaffectez-les d'abord.`,
            409
          );
        }
        await tx.account.deleteMany({ where: { id, agencyId: agency.id } });
      });
    }
    else return NextResponse.json({ error: "Type inconnu" }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
