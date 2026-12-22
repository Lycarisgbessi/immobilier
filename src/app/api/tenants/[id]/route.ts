import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope } from "@/lib/agency";
import { getSessionUser, isAdmin, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { optionalEnum, bounded } from "@/lib/validate";
import { TENANT_TYPES } from "@/lib/constants";
import { daysBetween } from "@/lib/format";

type Params = { params: Promise<{ id: string }> };

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

async function requireAdmin(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isAdmin(user.role)) {
    return NextResponse.json({ error: "Action réservée aux administrateurs" }, { status: 403 });
  }
  return null;
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const { agencyId, ownerId } = await getScope();
    // Cloisonnement propriétaire : locataire lié à ses biens uniquement
    const t = await db.tenant.findFirst({
      where: {
        id,
        agencyId,
        ...(ownerId
          ? { leases: { some: { property: { OR: [{ ownerId }, { parent: { ownerId } }] } } } }
          : {}),
      },
    });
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
    const guard = await requireStaff();
    if (guard) return guard;

    const { id } = await params;
    const agencyId = await getAgencyId();
    const body = await req.json();
    const data: Record<string, unknown> = {};
    // name est non nullable : on n'accepte qu'une valeur non vide ; les autres champs peuvent être vidés
    const name = bounded(body.name, 200);
    if (name) data.name = name;
    const type = optionalEnum(TENANT_TYPES, body.type, "Type");
    if (type) data.type = type;
    for (const [f, max] of [
      ["email", 200], ["phone", 40], ["idNumber", 100], ["profession", 200],
      ["employer", 200], ["guarantor", 200], ["address", 300], ["notes", 2000],
    ] as const) {
      if (body[f] !== undefined) data[f] = bounded(body[f], max);
    }
    if (Object.keys(data).length === 0) return NextResponse.json({ ok: true });
    const res = await db.tenant.updateMany({ where: { id, agencyId }, data: data as never });
    if (res.count === 0) throw new BusinessError("Locataire introuvable", 404);
    await writeAudit(db, {
      action: "UPDATE",
      entity: "Tenant",
      entityId: id,
      label: String(data.name ?? "Locataire"),
      details: { fields: Object.keys(data) },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = await requireAdmin();
    if (guard) return guard;

    const { id } = await params;
    const agencyId = await getAgencyId();
    const count = await db.lease.count({ where: { tenantId: id, agencyId } });
    if (count > 0) {
      return NextResponse.json({ error: "Ce locataire a des baux enregistrés." }, { status: 409 });
    }
    const t = await db.tenant.findFirst({ where: { id, agencyId }, select: { name: true } });
    const res = await db.tenant.deleteMany({ where: { id, agencyId } });
    if (res.count === 0) return NextResponse.json({ error: "Locataire introuvable" }, { status: 404 });
    await writeAudit(db, {
      action: "DELETE",
      entity: "Tenant",
      entityId: id,
      label: t?.name ?? null,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
