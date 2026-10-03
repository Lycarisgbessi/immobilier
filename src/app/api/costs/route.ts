import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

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
    const propertyId = req.nextUrl.searchParams.get("propertyId");
    const costs = await db.cost.findMany({
      where: { agencyId, ...(ownerId ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } } : {}), ...(propertyId ? { propertyId } : {}) },
      orderBy: { date: "desc" },
      include: { property: { select: { name: true } } },
    });
    return NextResponse.json({
      costs: costs.map((c) => ({
        id: c.id, propertyId: c.propertyId, propertyName: c.property?.name ?? null,
        category: c.category, label: c.label, amount: c.amount, currency: c.currency,
        date: c.date, vendor: c.vendor, notes: c.notes,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement des coûts" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const agencyId = await getAgencyId();
    const body = await req.json();
    if (!body.propertyId || !body.label || !body.amount) {
      return NextResponse.json({ error: "Bien, libellé et montant requis" }, { status: 400 });
    }
    const property = await db.property.findFirst({
      where: { id: body.propertyId, agencyId },
      select: { id: true },
    });
    if (!property) return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });
    const currency = body.currency || "GNF";
    let rate = 1;
    if (currency !== "GNF") {
      const fx = await db.fxRate.findFirst({ where: { agencyId, code: currency } });
      rate = fx?.rate ?? 1;
    }
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Montant invalide" }, { status: 400 });
    }
    const costDate = body.date ? new Date(body.date) : new Date();
    // Verrouillage de période : pas d'écriture rétroactive
    try {
      await assertUnlocked(costDate);
    } catch (e) {
      const lr = lockedResponse(e);
      if (lr) return lr;
      throw e;
    }
    // Coût capitalisé : alimente le coût de revient. Il ne crée une sortie de
    // trésorerie que si l'utilisateur coche « impacte la trésorerie » (recordTx).
    const recordTx = body.recordTx === true;
    const cost = await db.$transaction(async (tx) => {
      const created = await tx.cost.create({
        data: {
          agencyId,
          propertyId: body.propertyId,
          category: body.category || "OTHER",
          label: String(body.label),
          amount, currency, rate,
          date: costDate,
          vendor: body.vendor || null,
          notes: body.notes || null,
        },
      });
      if (recordTx) {
        await tx.tx.create({
          data: {
            agencyId, propertyId: body.propertyId, accountId: body.accountId || null,
            type: "OUT", category: created.category, label: created.label,
            amount: amount * rate, currency: "GNF",
            date: created.date, refType: "COST", refId: created.id,
          },
        });
      }
      return created;
    });
    await writeAudit(db, {
      action: "CREATE",
      entity: "Cost",
      entityId: cost.id,
      label: String(body.label),
      details: { amount: amount * rate, category: cost.category, recordTx },
    });
    return NextResponse.json({ id: cost.id }, { status: 201 });
  } catch (e) {
    const lr = lockedResponse(e);
    if (lr) return lr;
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
