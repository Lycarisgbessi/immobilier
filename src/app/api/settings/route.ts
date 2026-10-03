import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgency } from "@/lib/agency";
import { getSessionUser, isAdmin, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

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

    const agency = await getAgency();
    const [taxes, fxRates, accounts, users] = await Promise.all([
      db.tax.findMany({ where: { agencyId: agency.id }, orderBy: { name: "asc" } }),
      db.fxRate.findMany({ where: { agencyId: agency.id }, orderBy: { code: "asc" } }),
      db.account.findMany({ where: { agencyId: agency.id }, orderBy: { name: "asc" } }),
      db.user.findMany({
        where: { agencyId: agency.id },
        select: { id: true, name: true, email: true, role: true, active: true, createdAt: true },
        orderBy: { name: "asc" },
      }),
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
    for (const f of ["name", "monogram", "accentColor", "currency", "address", "phone", "email", "legalMentions", "invoicePrefix", "receiptPrefix"]) {
      if (body[f] !== undefined) data[f] = body[f];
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
        const locked = new Date(body.lockedUntil);
        if (!Number.isFinite(locked.getTime())) {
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
      const account = await db.account.create({
        data: {
          agencyId: agency.id, name: String(body.name || "Nouveau compte"),
          type: body.type || "CASH", balance: Number(body.balance) || 0,
        },
      });
      return NextResponse.json({ id: account.id }, { status: 201 });
    }
    return NextResponse.json({ error: "Type inconnu" }, { status: 400 });
  } catch (e) {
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
      // Un compte avec des mouvements ne peut pas être supprimé (intégrité financière)
      const txCount = await db.tx.count({ where: { accountId: id, agencyId: agency.id } });
      if (txCount > 0) {
        return NextResponse.json(
          { error: `Ce compte porte ${txCount} mouvement(s) — supprimez ou réaffectez-les d'abord.` },
          { status: 409 }
        );
      }
      await db.account.deleteMany({ where: { id, agencyId: agency.id } });
    }
    else return NextResponse.json({ error: "Type inconnu" }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
