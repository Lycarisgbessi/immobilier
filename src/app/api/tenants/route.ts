import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { optionalEnum, bounded, boundedRequired } from "@/lib/validate";
import { TENANT_TYPES } from "@/lib/constants";
import { daysBetween } from "@/lib/format";

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

export async function GET() {
  try {
    const { agencyId, ownerId } = await getScope();
    // Cloisonnement propriétaire : locataires liés aux baux de ses biens uniquement
    const of = ownerId
      ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } }
      : {};
    const [tenants, leases, dues] = await Promise.all([
      db.tenant.findMany({
        where: {
          agencyId,
          ...(ownerId
            ? { leases: { some: { property: { OR: [{ ownerId }, { parent: { ownerId } }] } } } }
            : {}),
        },
        orderBy: { name: "asc" },
      }),
      db.lease.findMany({ where: { agencyId, ...of } }),
      db.due.findMany({ where: { agencyId, ...of } }),
    ]);
    const now = new Date();
    const items = tenants.map((t) => {
      const myLeases = leases.filter((l) => l.tenantId === t.id);
      const myDues = dues.filter((d) => d.tenantId === t.id);
      const activeLeases = myLeases.filter(
        (l) => l.status === "ACTIVE" && new Date(l.startDate) <= now && now <= new Date(l.endDate)
      ).length;
      const totalPaid = myDues.reduce((s, d) => s + d.paidAmount, 0);
      const lateCount = myDues.filter((d) => d.status === "LATE" || d.status === "PARTIAL").length;
      // Score de risque simple : 0 (faible) à 100 (élevé)
      const riskScore = Math.min(100, lateCount * 25 + (activeLeases === 0 && myLeases.length > 0 ? 10 : 0));
      return {
        id: t.id, name: t.name, type: t.type, email: t.email, phone: t.phone,
        idNumber: t.idNumber, profession: t.profession, employer: t.employer,
        guarantor: t.guarantor, address: t.address, notes: t.notes,
        activeLeases, totalPaid, lateCount, riskScore,
      };
    });
    return NextResponse.json({ tenants: items });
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
    const tenant = await db.tenant.create({
      data: {
        agencyId,
        name: boundedRequired(body.name, "Le nom", 200),
        type: optionalEnum(TENANT_TYPES, body.type, "Type") ?? "INDIVIDUAL",
        email: bounded(body.email, 200), phone: bounded(body.phone, 40),
        idNumber: bounded(body.idNumber, 100), profession: bounded(body.profession, 200),
        employer: bounded(body.employer, 200), guarantor: bounded(body.guarantor, 200),
        address: bounded(body.address, 300), notes: bounded(body.notes, 2000),
      },
    });
    await writeAudit(db, {
      action: "CREATE",
      entity: "Tenant",
      entityId: tenant.id,
      label: tenant.name,
    });
    return NextResponse.json({ id: tenant.id }, { status: 201 });
  } catch (e) {
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
