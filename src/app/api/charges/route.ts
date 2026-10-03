import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";

export async function GET(req: NextRequest) {
  try {
    const agencyId = await getAgencyId();
    const propertyId = req.nextUrl.searchParams.get("propertyId");
    const charges = await db.charge.findMany({
      where: { agencyId, ...(propertyId ? { propertyId } : {}) },
      orderBy: { date: "desc" },
      include: { property: { select: { name: true } } },
    });
    return NextResponse.json({
      charges: charges.map((c) => ({
        id: c.id, propertyId: c.propertyId, propertyName: c.property?.name ?? null,
        category: c.category, label: c.label, amount: c.amount, currency: c.currency,
        frequency: c.frequency, date: c.date, paidBy: c.paidBy, rebillable: c.rebillable,
        status: c.status, supplier: c.supplier, budget: c.budget, notes: c.notes,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement des charges" }, { status: 500 });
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
    const frequency = body.frequency || "ONE_TIME";
    const startDate = body.date ? new Date(body.date) : new Date();
    const status = body.status || "PAID";

    const createCharge = (d: Date) =>
      db.charge.create({
        data: {
          agencyId, propertyId: body.propertyId, category: body.category || "OTHER",
          label: String(body.label), amount, currency, rate, frequency,
          date: d, paidBy: body.paidBy || "OWNER", rebillable: !!body.rebillable,
          status, supplier: body.supplier || null, budget: body.budget ? Number(body.budget) : null,
          notes: body.notes || null,
        },
      });

    // Charge récurrente : matérialise les occurrences de la date de début jusqu'à aujourd'hui (+3 mois)
    const occurrences: Date[] = [startDate];
    if (frequency !== "ONE_TIME") {
      const step = frequency === "MONTHLY" ? 1 : frequency === "QUARTERLY" ? 3 : 12;
      const horizon = new Date();
      horizon.setMonth(horizon.getMonth() + 3);
      const cursor = new Date(startDate);
      while (true) {
        cursor.setMonth(cursor.getMonth() + step);
        if (cursor > horizon) break;
        occurrences.push(new Date(cursor));
      }
    }
    const first = await createCharge(occurrences[0]);
    for (let i = 1; i < occurrences.length; i++) {
      await createCharge(occurrences[i]);
    }
    // Mouvement financier uniquement pour les occurrences passées et payées
    const now = new Date();
    if (status === "PAID") {
      for (const d of occurrences) {
        if (d <= now) {
          await db.tx.create({
            data: {
              agencyId, propertyId: body.propertyId, accountId: body.accountId || null,
              type: "OUT", category: body.category || "OTHER", label: String(body.label),
              amount: amount * rate, currency: "GNF", date: d, refType: "CHARGE", refId: first.id,
            },
          });
        }
      }
    }
    return NextResponse.json({ id: first.id, occurrences: occurrences.length }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
