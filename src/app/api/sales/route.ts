import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { computeAllMetrics } from "@/lib/calc";

export async function GET() {
  try {
    const agencyId = await getAgencyId();
    const [sales, bundle] = await Promise.all([
      db.sale.findMany({
        where: { agencyId },
        orderBy: { saleDate: "desc" },
        include: { property: { select: { name: true } } },
      }),
      computeAllMetrics(agencyId),
    ]);
    return NextResponse.json({
      sales: sales.map((s) => {
        const m = bundle.metrics.get(s.propertyId);
        return {
          id: s.id, propertyId: s.propertyId, propertyName: s.property?.name ?? "—",
          buyerName: s.buyerName, buyerPhone: s.buyerPhone, buyerEmail: s.buyerEmail,
          listPrice: s.listPrice, listDate: s.listDate, salePrice: s.salePrice,
          saleDate: s.saleDate, fees: s.fees, paymentMode: s.paymentMode,
          status: s.status, notes: s.notes,
          capitalGain: m?.capitalGain ?? null,
          capitalGainPct: m?.capitalGainPct ?? null,
        };
      }),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

/** Mise en vente (status LISTED) ou vente réalisée (SOLD) */
export async function POST(req: NextRequest) {
  try {
    const agencyId = await getAgencyId();
    const body = await req.json();
    if (!body.propertyId || !body.buyerName) {
      return NextResponse.json({ error: "Bien et acheteur requis" }, { status: 400 });
    }
    const status = body.status || "SOLD";
    const saleData = {
      agencyId, propertyId: body.propertyId, buyerName: String(body.buyerName),
      buyerPhone: body.buyerPhone || null, buyerEmail: body.buyerEmail || null,
      listPrice: body.listPrice ? Number(body.listPrice) : null,
      listDate: body.listDate ? new Date(body.listDate) : null,
      salePrice: Number(body.salePrice) || 0,
      saleDate: body.saleDate ? new Date(body.saleDate) : new Date(),
      fees: Number(body.fees) || 0,
      paymentMode: body.paymentMode || "CASH",
      status,
      notes: body.notes || null,
    };
    let sale;
    const existing = await db.sale.findFirst({ where: { propertyId: body.propertyId, agencyId } });
    if (existing) {
      sale = await db.sale.update({ where: { id: existing.id }, data: saleData });
    } else {
      sale = await db.sale.create({ data: saleData });
    }

    if (status === "SOLD") {
      await db.property.update({
        where: { id: body.propertyId },
        data: { status: "SOLD", purpose: "SALE" },
      });
      // Termine les baux actifs du bien
      const activeLeases = await db.lease.findMany({
        where: { propertyId: body.propertyId, status: "ACTIVE" },
      });
      for (const l of activeLeases) {
        await db.lease.update({ where: { id: l.id }, data: { status: "ENDED" } });
        await db.due.deleteMany({ where: { leaseId: l.id, status: "UPCOMING" } });
      }
      // Mouvement financier — entrée du prix de vente
      await db.tx.create({
        data: {
          agencyId, propertyId: body.propertyId, accountId: body.accountId || null,
          type: "IN", category: "VENTE", label: `Prix de vente — ${body.propertyName ?? "bien"}`,
          amount: Number(body.salePrice) || 0, currency: "GNF",
          date: saleData.saleDate, refType: "SALE", refId: sale.id,
        },
      });
    } else if (status === "LISTED") {
      await db.property.update({
        where: { id: body.propertyId },
        data: { status: "FOR_SALE", purpose: "SALE" },
      });
    }
    return NextResponse.json({ id: sale.id }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur d'enregistrement" }, { status: 500 });
  }
}
