import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import {
  optionalEnum, bounded, boundedRequired, requirePositiveAmount, parseFlexibleDate,
} from "@/lib/validate";
import { transaction, createTxWithBalance } from "@/lib/treasury";
import { runTemporalSync } from "@/lib/schedule";
import {
  CHARGE_CATEGORIES, CHARGE_FREQUENCIES,
} from "@/lib/constants";

const CHARGE_STATUS = ["TO_PAY", "PAID"] as const;
const PAID_BY = ["OWNER", "TENANT"] as const;

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

function lockedResponse(e: unknown): NextResponse | null {
  if (e instanceof PeriodLockedError) {
    return NextResponse.json(
      { error: e.message, code: "PERIOD_LOCKED", lockedUntil: e.lockedUntil.toISOString() },
      { status: 409 }
    );
  }
  return null;
}

export async function GET(req: NextRequest) {
  try {
    const { agencyId, ownerId } = await getScope();
    const sp = req.nextUrl.searchParams;
    const propertyId = sp.get("propertyId");
    const rebillableOnly = sp.get("rebillable") === "1";

    // Moteur temporel : occurrences récurrentes à jour
    await runTemporalSync(agencyId);

    // Charges déjà refacturées (refsJson des factures de type CHARGES)
    const rebillInvoices = await db.invoice.findMany({
      where: { agencyId, refsJson: { not: null } },
      select: { refsJson: true },
    });
    const refacturedIds = new Set<string>();
    for (const inv of rebillInvoices) {
      try {
        const refs = JSON.parse(inv.refsJson ?? "{}") as { chargeIds?: string[] };
        for (const cid of refs.chargeIds ?? []) refacturedIds.add(cid);
      } catch {
        // refsJson invalide : ignoré
      }
    }

    const charges = await db.charge.findMany({
      where: {
        agencyId,
        ...(ownerId ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } } : {}),
        ...(rebillableOnly ? { rebillable: true, status: "PAID" } : {}),
        ...(propertyId ? { propertyId } : {}),
      },
      orderBy: { date: "desc" },
      include: {
        property: {
          select: {
            name: true,
            leases: {
              where: { status: "ACTIVE" },
              select: { tenant: { select: { name: true } } },
              take: 1,
            },
          },
        },
      },
    });
    // Mode « à refacturer » : les charges déjà refacturées sont exclues de la liste
    const visible = rebillableOnly
      ? charges.filter((c) => !refacturedIds.has(c.id))
      : charges;
    return NextResponse.json({
      charges: visible.map((c) => ({
        id: c.id, propertyId: c.propertyId, propertyName: c.property?.name ?? null,
        category: c.category, label: c.label, amount: c.amount, currency: c.currency,
        frequency: c.frequency, date: c.date.toISOString(), paidBy: c.paidBy,
        rebillable: c.rebillable, status: c.status, supplier: c.supplier,
        budget: c.budget, notes: c.notes,
        tenantName: c.property?.leases?.[0]?.tenant?.name ?? null,
        refactured: refacturedIds.has(c.id),
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement des charges" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const agencyId = await getAgencyId();
    const body = await req.json();
    if (!body.propertyId) throw new BusinessError("Bien requis");
    const label = boundedRequired(body.label, "Libellé", 200);
    const amount = requirePositiveAmount(body.amount, "Montant");
    const category = optionalEnum(CHARGE_CATEGORIES, body.category, "Catégorie") ?? "OTHER";
    const frequency = body.frequency ? requireEnumStrict(body.frequency) : "ONE_TIME";
    const status = body.status ? requireStatus(body.status) : "PAID";
    const paidBy = body.paidBy ? requirePaidBy(body.paidBy) : "OWNER";
    const supplier = bounded(body.supplier, 160);
    const notes = bounded(body.notes, 1000);
    const budget = body.budget != null && body.budget !== "" ? requirePositiveAmount(body.budget, "Budget") : null;

    const property = await db.property.findFirst({
      where: { id: body.propertyId, agencyId },
      select: { id: true },
    });
    if (!property) throw new BusinessError("Bien introuvable", 404);

    const currency = body.currency || "GNF";
    let rate = 1;
    if (currency !== "GNF") {
      const fx = await db.fxRate.findFirst({ where: { agencyId, code: currency } });
      rate = fx?.rate ?? 1;
    }
    const startDate = parseFlexibleDate(body.date) ?? new Date();

    // Verrouillage de période : écriture rétroactive interdite
    try {
      await assertUnlocked(startDate);
    } catch (e) {
      const lr = lockedResponse(e);
      if (lr) return lr;
      throw e;
    }

    // Charge récurrente : matérialise les occurrences de la date de début jusqu'à aujourd'hui (+3 mois)
    const occurrences: Date[] = [startDate];
    if (frequency !== "ONE_TIME") {
      const step = frequency === "MONTHLY" ? 1 : frequency === "QUARTERLY" ? 3 : 12;
      const horizon = new Date();
      horizon.setMonth(horizon.getMonth() + 3);
      const cursor = new Date(startDate);
      let guardCount = 0;
      while (guardCount < 240) {
        cursor.setMonth(cursor.getMonth() + step);
        if (cursor > horizon) break;
        occurrences.push(new Date(cursor));
        guardCount++;
      }
    }

    const result = await transaction(db, async (tx) => {
      let firstId = "";
      const now = new Date();
      for (let i = 0; i < occurrences.length; i++) {
        const occurrence = occurrences[i];
        // Exactitude : une occurrence future ne peut pas être « payée » —
        // elle serait comptée comme dépense réelle sans aucune sortie de caisse.
        const occurrenceStatus =
          status === "PAID" && occurrence > now ? "TO_PAY" : status;
        const charge = await tx.charge.create({
          data: {
            agencyId, propertyId: body.propertyId, category, label, amount, currency, rate, frequency,
            date: occurrence, paidBy, rebillable: !!body.rebillable,
            status: occurrenceStatus, supplier, budget, notes,
          },
        });
        if (i === 0) firstId = charge.id;
        // Mouvement financier uniquement pour les occurrences passées et payées,
        // via le helper de trésorerie (compte validé + solde ajusté).
        if (occurrenceStatus === "PAID" && occurrence <= now) {
          await createTxWithBalance(tx, {
            agencyId,
            propertyId: body.propertyId,
            accountId: body.accountId ? String(body.accountId) : null,
            type: "OUT",
            category,
            label,
            amount: amount * rate,
            currency: "GNF",
            date: occurrence,
            refType: "CHARGE",
            refId: charge.id,
          });
        }
      }
      return firstId;
    });

    await writeAudit(db, {
      action: "CREATE",
      entity: "Charge",
      entityId: result,
      label,
      details: { amount, frequency, occurrences: occurrences.length, status },
    });

    return NextResponse.json({ id: result, occurrences: occurrences.length }, { status: 201 });
  } catch (e) {
    const lr = lockedResponse(e);
    if (lr) return lr;
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}

function requireEnumStrict(v: unknown): string {
  const s = String(v);
  if (!(CHARGE_FREQUENCIES as Record<string, string>)[s]) {
    throw new BusinessError("Valeur invalide pour « Fréquence »");
  }
  return s;
}

function requireStatus(v: unknown): string {
  const s = String(v);
  if (!(CHARGE_STATUS as readonly string[]).includes(s)) {
    throw new BusinessError("Valeur invalide pour « Statut »");
  }
  return s;
}

function requirePaidBy(v: unknown): string {
  const s = String(v);
  if (!(PAID_BY as readonly string[]).includes(s)) {
    throw new BusinessError("Valeur invalide pour « À la charge de »");
  }
  return s;
}
