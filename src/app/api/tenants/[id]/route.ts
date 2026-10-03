import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { daysBetween } from "@/lib/format";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const agencyId = await getAgencyId();
    const t = await db.tenant.findFirst({ where: { id, agencyId } });
    if (!t) return NextResponse.json({ error: "Locataire introuvable" }, { status: 404 });
    const [leases, dues, payments] = await Promise.all([
      db.lease.findMany({
        where: { tenantId: id, agencyId },
        orderBy: { startDate: "desc" },
        include: { property: { select: { name: true } } },
      }),
      db.due.findMany({ where: { tenantId: id, agencyId }, orderBy: { dueDate: "desc" } }),
      db.payment.findMany({
        where: { tenantId: id, agencyId },
        orderBy: { date: "desc" },
        include: { property: { select: { name: true } } },
      }),
    ]);
    const now = new Date();
    const lateDues = dues.filter((d) => d.status === "LATE" || d.status === "PARTIAL");
    const riskScore = Math.min(100, lateDues.length * 25);
    return NextResponse.json({
      tenant: {
        id: t.id, name: t.name, type: t.type, email: t.email, phone: t.phone,
        idNumber: t.idNumber, profession: t.profession, employer: t.employer,
        guarantor: t.guarantor, address: t.address, notes: t.notes,
        activeLeases: leases.filter(
          (l) => l.status === "ACTIVE" && new Date(l.startDate) <= now && now <= new Date(l.endDate)
        ).length,
        totalPaid: dues.reduce((s, d) => s + d.paidAmount, 0),
        lateCount: lateDues.length,
        riskScore,
      },
      leases: leases.map((l) => ({
        id: l.id, propertyId: l.propertyId, propertyName: l.property?.name ?? "—",
        tenantId: l.tenantId, tenantName: t.name, startDate: l.startDate, endDate: l.endDate,
        renewal: l.renewal, rentAmount: l.rentAmount, chargesAmount: l.chargesAmount,
        currency: l.currency, frequency: l.frequency, dueDay: l.dueDay, deposit: l.deposit,
        advance: l.advance, chargesIncluded: l.chargesIncluded, clauses: l.clauses,
        status: l.status, notes: l.notes,
      })),
      dues: dues.map((d) => ({
        ...d,
        propertyName: leases.find((l) => l.id === d.leaseId)?.property?.name ?? null,
      })),
      payments: payments.map((p) => ({
        id: p.id, leaseId: p.leaseId, dueId: p.dueId, propertyId: p.propertyId,
        propertyName: p.property?.name ?? null, tenantName: t.name, amount: p.amount,
        currency: p.currency, method: p.method, reference: p.reference, date: p.date,
        notes: p.notes,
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
    for (const f of ["name", "type", "email", "phone", "idNumber", "profession", "employer", "guarantor", "address", "notes"]) {
      if (body[f] !== undefined) data[f] = body[f] || null;
    }
    await db.tenant.updateMany({ where: { id, agencyId }, data: data as never });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const count = await db.lease.count({ where: { tenantId: id } });
    if (count > 0) {
      return NextResponse.json({ error: "Ce locataire a des baux enregistrés." }, { status: 409 });
    }
    await db.tenant.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
