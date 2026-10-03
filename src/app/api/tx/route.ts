import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, assertUnlocked, PeriodLockedError } from "@/lib/agency";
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
    if (!body.type || !body.label || !body.amount) {
      return NextResponse.json({ error: "Type, libellé et montant requis" }, { status: 400 });
    }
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
    if (!["IN", "OUT"].includes(body.type)) {
      return NextResponse.json({ error: "Type de mouvement invalide" }, { status: 400 });
    }
    const txDate = body.date ? new Date(body.date) : new Date();
    // Verrouillage de période : pas d'écriture rétroactive
    try {
      await assertUnlocked(txDate);
    } catch (e) {
      const lr = lockedResponse(e);
      if (lr) return lr;
      throw e;
    }
    let accountId: string | null = null;
    if (body.accountId) {
      const account = await db.account.findFirst({
        where: { id: body.accountId, agencyId },
        select: { id: true },
      });
      if (!account) return NextResponse.json({ error: "Compte introuvable" }, { status: 404 });
      accountId = account.id;
    }
    const signed = body.type === "IN" ? amount * rate : -(amount * rate);
    const tx = await db.$transaction(async (t) => {
      const created = await t.tx.create({
        data: {
          agencyId, propertyId: body.propertyId || null, accountId,
          type: body.type, category: body.category || "OTHER", label: String(body.label),
          amount: amount * rate, currency: "GNF",
          date: txDate,
          refType: body.refType || "OTHER", notes: body.notes || null,
        },
      });
      if (accountId) {
        await t.account.update({
          where: { id: accountId },
          data: { balance: { increment: signed } },
        });
      }
      return created;
    });
    await writeAudit(db, {
      action: "CREATE",
      entity: "Tx",
      entityId: tx.id,
      label: String(body.label),
      details: { type: body.type, category: body.category || "OTHER", amount: amount * rate, date: txDate.toISOString() },
    });
    return NextResponse.json({ id: tx.id }, { status: 201 });
  } catch (e) {
    const lr = lockedResponse(e);
    if (lr) return lr;
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
