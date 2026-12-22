import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { bounded, boundedRequired, requirePositiveAmount, parseFlexibleDate } from "@/lib/validate";
import { createTxWithBalance } from "@/lib/treasury";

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
    // La trésorerie générale de l'agence est réservée au personnel
    const guard = await requireStaff();
    if (guard) return guard;
    const agencyId = await getAgencyId();
    const sp = req.nextUrl.searchParams;
    const type = sp.get("type");
    const propertyId = sp.get("propertyId");
    const from = sp.get("from");
    const to = sp.get("to");
    const txs = await db.tx.findMany({
      where: {
        agencyId,
        ...(type ? { type } : {}),
        ...(propertyId ? { propertyId } : {}),
        ...(from || to
          ? { date: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } }
          : {}),
      },
      orderBy: { date: "desc" },
      include: {
        property: { select: { name: true } },
        account: { select: { name: true } },
      },
    });
    return NextResponse.json({
      txs: txs.map((t) => ({
        id: t.id, propertyId: t.propertyId, propertyName: t.property?.name ?? null,
        accountId: t.accountId, accountName: t.account?.name ?? null,
        type: t.type, category: t.category, label: t.label, amount: t.amount,
        currency: t.currency, date: t.date.toISOString(), refType: t.refType,
        refId: t.refId, notes: t.notes,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const agencyId = await getAgencyId();
    const body = await req.json();
    const type = String(body.type ?? "");
    if (!["IN", "OUT"].includes(type)) {
      throw new BusinessError("Type de mouvement invalide");
    }
    const label = boundedRequired(body.label, "Libellé", 200);
    const amount = requirePositiveAmount(body.amount, "Montant");
    const currency = body.currency || "GNF";
    let rate = 1;
    if (currency !== "GNF") {
      const fx = await db.fxRate.findFirst({ where: { agencyId, code: currency } });
      rate = fx?.rate ?? 1;
    }
    const txDate = parseFlexibleDate(body.date) ?? new Date();
    // Verrouillage de période : pas d'écriture rétroactive
    try {
      await assertUnlocked(txDate);
    } catch (e) {
      const lr = lockedResponse(e);
      if (lr) return lr;
      throw e;
    }
    // Mouvement + solde du compte dans la même transaction — helper unique
    // (compte validé dans l'agence ; 404 sinon).
    const created = await db.$transaction((t) =>
      createTxWithBalance(t, {
        agencyId,
        propertyId: body.propertyId || null,
        accountId: body.accountId ? String(body.accountId) : null,
        type: type as "IN" | "OUT",
        category: bounded(body.category, 60) || "OTHER",
        label,
        amount: amount * rate,
        currency: "GNF",
        date: txDate,
        refType: bounded(body.refType, 30) || "OTHER",
        notes: bounded(body.notes, 500),
      })
    );
    await writeAudit(db, {
      action: "CREATE",
      entity: "Tx",
      entityId: created.id,
      label,
      details: { type, category: created.category, amount: amount * rate, date: txDate.toISOString() },
    });
    return NextResponse.json({ id: created.id }, { status: 201 });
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
