import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";

export async function GET(req: NextRequest) {
  try {
    const agencyId = await getAgencyId();
    const propertyId = req.nextUrl.searchParams.get("propertyId");
    const costs = await db.cost.findMany({
      where: { agencyId, ...(propertyId ? { propertyId } : {}) },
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
    const agencyId = await getAgencyId();
    const body = await req.json();
    if (!body.propertyId || !body.label || !body.amount) {
      return NextResponse.json({ error: "Bien, libellé et montant requis" }, { status: 400 });
    }
    const currency = body.currency || "GNF";
    let rate = 1;
    if (currency !== "GNF") {
      const fx = await db.fxRate.findFirst({ where: { agencyId, code: currency } });
      rate = fx?.rate ?? 1;
    }
    const amount = Number(body.amount);
    const cost = await db.cost.create({
      data: {
        agencyId,
        propertyId: body.propertyId,
        category: body.category || "OTHER",
        label: String(body.label),
        amount, currency, rate,
        date: body.date ? new Date(body.date) : new Date(),
        vendor: body.vendor || null,
        notes: body.notes || null,
      },
    });
    // Mouvement financier associé (sortie)
    await db.tx.create({
      data: {
        agencyId, propertyId: body.propertyId, accountId: body.accountId || null,
        type: "OUT", category: cost.category, label: cost.label,
        amount: amount * rate, currency: "GNF",
        date: cost.date, refType: "COST", refId: cost.id,
      },
    });
    return NextResponse.json({ id: cost.id }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
