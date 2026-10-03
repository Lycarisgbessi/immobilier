import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const agencyId = await getAgencyId();
    const l = await db.lease.findFirst({
      where: { id, agencyId },
      include: { tenant: true, property: { select: { name: true, parentId: true } } },
    });
    if (!l) return NextResponse.json({ error: "Bail introuvable" }, { status: 404 });
    const dues = await db.due.findMany({ where: { leaseId: id }, orderBy: { dueDate: "asc" } });
    const payments = await db.payment.findMany({
      where: { leaseId: id }, orderBy: { date: "desc" },
      include: { invoice: { select: { number: true } } },
    });
    return NextResponse.json({
      lease: {
        id: l.id, propertyId: l.propertyId, propertyName: l.property?.name ?? "—",
        tenantId: l.tenantId, tenantName: l.tenant?.name ?? "—", tenantPhone: l.tenant?.phone,
        startDate: l.startDate, endDate: l.endDate, renewal: l.renewal,
        rentAmount: l.rentAmount, chargesAmount: l.chargesAmount, currency: l.currency,
        frequency: l.frequency, dueDay: l.dueDay, deposit: l.deposit, advance: l.advance,
        chargesIncluded: l.chargesIncluded, clauses: l.clauses, status: l.status, notes: l.notes,
      },
      dues,
      payments: payments.map((p) => ({
        id: p.id, amount: p.amount, currency: p.currency, method: p.method,
        reference: p.reference, date: p.date, dueId: p.dueId,
        invoiceNumber: p.invoice?.number ?? null,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const agencyId = await getAgencyId();
    const body = await req.json();
    const data: Record<string, unknown> = {};
    if (body.status) data.status = body.status;
    if (body.clauses !== undefined) data.clauses = body.clauses;
    if (body.notes !== undefined) data.notes = body.notes;
    await db.lease.updateMany({ where: { id, agencyId }, data: data as never });
    if (body.status === "TERMINATED" || body.status === "ENDED") {
      const lease = await db.lease.findFirst({ where: { id } });
      if (lease) {
        // libère l'unité ; les échéances futures non payées sont annulées (supprimées)
        await db.property.update({ where: { id: lease.propertyId }, data: { status: "AVAILABLE" } });
        await db.due.deleteMany({ where: { leaseId: id, status: "UPCOMING" } });
      }
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}
