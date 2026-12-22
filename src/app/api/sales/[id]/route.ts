import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope } from "@/lib/agency";
import { monthsBetween } from "@/lib/format";

type Params = { params: Promise<{ id: string }> };

/** Fiche de plus-value détaillée d'une vente (trésorerie réelle) */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const { agencyId, ownerId } = await getScope();
    const sale = await db.sale.findFirst({
      where: {
        id,
        agencyId,
        // Cloisonnement propriétaire : vente liée à ses biens (ou unités)
        ...(ownerId
          ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } }
          : {}),
      },
      include: { property: { select: { name: true, type: true, address: true, city: true } } },
    });
    if (!sale) return NextResponse.json({ error: "Vente introuvable" }, { status: 404 });

    const [costs, charges, payments, txsOut] = await Promise.all([
      db.cost.findMany({ where: { propertyId: sale.propertyId }, orderBy: { date: "asc" } }),
      db.charge.findMany({ where: { propertyId: sale.propertyId }, orderBy: { date: "asc" } }),
      db.payment.findMany({ where: { propertyId: sale.propertyId } }),
      // Sorties de trésorerie du bien hors coûts/charges (mouvements libres)
      db.tx.findMany({ where: { propertyId: sale.propertyId, agencyId, type: "OUT" } }),
    ]);

    const gainLines: { label: string; amount: number; kind: "out" | "in" }[] = [];
    const costsByCat = new Map<string, number>();
    for (const c of costs) {
      costsByCat.set(c.category, (costsByCat.get(c.category) ?? 0) + c.amount * (c.rate || 1));
    }
    for (const [cat, amount] of costsByCat) gainLines.push({ label: cat, amount, kind: "out" });

    // Charges payées uniquement (trésorerie réelle — les charges à payer ne
    // sont pas encore sorties de caisse)
    const chargesPaid = charges
      .filter((c) => c.status === "PAID")
      .reduce((s, c) => s + c.amount * (c.rate || 1), 0);
    gainLines.push({ label: "Charges d'exploitation payées", amount: chargesPaid, kind: "out" });

    // Autres sorties : mouvements OUT libres (refType OTHER) et mouvements COST
    // dont le coût d'origine n'existe plus (protection anti double comptage :
    // les coûts existants sont déjà comptés ci-dessus via les Cost)
    const costIds = new Set(costs.map((c) => c.id));
    let otherOut = 0;
    for (const t of txsOut) {
      if (t.refType === "OTHER") otherOut += t.amount;
      else if (t.refType === "COST" && t.refId && !costIds.has(t.refId)) otherOut += t.amount;
    }
    if (otherOut > 0) {
      gainLines.push({ label: "Autres sorties de trésorerie", amount: otherOut, kind: "out" });
    }

    gainLines.push({ label: "Prix de vente", amount: sale.salePrice, kind: "in" });
    if (sale.fees) gainLines.push({ label: "Frais de vente", amount: sale.fees, kind: "out" });

    const costsTotal = [...costsByCat.values()].reduce((s, v) => s + v, 0);
    const costOfOwnership = costsTotal + chargesPaid + otherOut;
    const capitalGain = sale.salePrice - sale.fees - costOfOwnership;
    const rentsCollected = payments.reduce((s, p) => s + p.amount, 0);
    const firstDate = costs[0] ? new Date(costs[0].date) : new Date(sale.createdAt);
    const holdingMonths = monthsBetween(firstDate, new Date(sale.saleDate));
    const globalResult = capitalGain + rentsCollected;

    return NextResponse.json({
      sale: {
        id: sale.id, propertyId: sale.propertyId,
        propertyName: sale.property?.name ?? "—", buyerName: sale.buyerName,
        buyerPhone: sale.buyerPhone, buyerEmail: sale.buyerEmail,
        listPrice: sale.listPrice, listDate: sale.listDate, salePrice: sale.salePrice,
        saleDate: sale.saleDate, fees: sale.fees, paymentMode: sale.paymentMode,
        status: sale.status, notes: sale.notes,
        capitalGain, capitalGainPct: costOfOwnership > 0 ? capitalGain / costOfOwnership : null,
      },
      gainLines,
      costsTotal, chargesTotal: chargesPaid, otherOut,
      costOfOwnership, rentsCollected,
      holdingMonths, globalResult,
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}
