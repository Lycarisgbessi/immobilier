import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";

export async function GET(req: NextRequest) {
  try {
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
        currency: t.currency, date: t.date, refType: t.refType, notes: t.notes,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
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
    const tx = await db.tx.create({
      data: {
        agencyId, propertyId: body.propertyId || null, accountId: body.accountId || null,
        type: body.type, category: body.category || "OTHER", label: String(body.label),
        amount: amount * rate, currency: "GNF",
        date: body.date ? new Date(body.date) : new Date(),
        refType: body.refType || "OTHER", notes: body.notes || null,
      },
    });
    if (body.accountId) {
      await db.account.update({
        where: { id: body.accountId },
        data: { balance: { increment: body.type === "IN" ? amount * rate : -amount * rate } },
      });
    }
    return NextResponse.json({ id: tx.id }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
