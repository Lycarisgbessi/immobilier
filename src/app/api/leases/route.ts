import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";

export async function GET(req: NextRequest) {
  try {
    const agencyId = await getAgencyId();
    const status = req.nextUrl.searchParams.get("status");
    const [leases, dues] = await Promise.all([
      db.lease.findMany({
        where: { agencyId, ...(status ? { status } : {}) },
        orderBy: { startDate: "desc" },
        include: {
          tenant: { select: { name: true } },
          property: { select: { name: true } },
        },
      }),
      db.due.findMany({ where: { agencyId } }),
    ]);
    return NextResponse.json({
      leases: leases.map((l) => {
        const ld = dues.filter((d) => d.leaseId === l.id);
        return {
          id: l.id, propertyId: l.propertyId, propertyName: l.property?.name ?? "—",
          tenantId: l.tenantId, tenantName: l.tenant?.name ?? "—",
          startDate: l.startDate, endDate: l.endDate, renewal: l.renewal,
          rentAmount: l.rentAmount, chargesAmount: l.chargesAmount, currency: l.currency,
          frequency: l.frequency, dueDay: l.dueDay, deposit: l.deposit, advance: l.advance,
          chargesIncluded: l.chargesIncluded, clauses: l.clauses, status: l.status,
          notes: l.notes,
          duesCount: ld.length,
          paidCount: ld.filter((d) => d.status === "PAID").length,
          lateCount: ld.filter((d) => d.status === "LATE").length,
        };
      }),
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
    if (!body.propertyId || !body.tenantId || !body.rentAmount || !body.startDate || !body.endDate) {
      return NextResponse.json(
        { error: "Bien, locataire, loyer et dates requis" },
        { status: 400 }
      );
    }
    const startDate = new Date(body.startDate);
    const endDate = new Date(body.endDate);
    if (endDate <= startDate) {
      return NextResponse.json({ error: "La date de fin doit suivre la date de début" }, { status: 400 });
    }
    const frequency = body.frequency || "MONTHLY";
    const dueDay = Math.max(1, Math.min(28, Number(body.dueDay) || 1));
    const rentAmount = Number(body.rentAmount);

    const lease = await db.lease.create({
      data: {
        agencyId, propertyId: body.propertyId, tenantId: body.tenantId,
        startDate, endDate, renewal: body.renewal || "TACIT",
        rentAmount, chargesAmount: Number(body.chargesAmount) || 0,
        currency: body.currency || "GNF", frequency, dueDay,
        deposit: Number(body.deposit) || 0, advance: Number(body.advance) || 0,
        chargesIncluded: !!body.chargesIncluded, clauses: body.clauses || null,
        status: body.status || "ACTIVE", notes: body.notes || null,
      },
    });

    // Mise à jour du statut du bien / de l'unité
    await db.property.update({
      where: { id: body.propertyId },
      data: { status: body.status === "DRAFT" ? "AVAILABLE" : "RENTED" },
    });

    // Génération de l'échéancier (jusqu'à +2 mois après la fin, borné à aujourd'hui + 24)
    const step = frequency === "MONTHLY" ? 1 : frequency === "QUARTERLY" ? 3 : 12;
    const duesData: {
      agencyId: string; leaseId: string; propertyId: string; tenantId: string;
      dueDate: Date; amount: number; status: string;
    }[] = [];
    const now = new Date();
    const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), dueDay);
    if (cursor < startDate) cursor.setMonth(cursor.getMonth() + step);
    let guard = 0;
    while (cursor <= endDate && guard < 240) {
      const isPast = cursor < now;
      duesData.push({
        agencyId, leaseId: lease.id, propertyId: body.propertyId, tenantId: body.tenantId,
        dueDate: new Date(cursor), amount: rentAmount,
        status: isPast ? "LATE" : "UPCOMING",
      });
      cursor.setMonth(cursor.getMonth() + step);
      guard++;
    }
    if (duesData.length) {
      await db.due.createMany({ data: duesData });
    }
    return NextResponse.json({ id: lease.id, duesCreated: duesData.length }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de création du bail" }, { status: 500 });
  }
}
