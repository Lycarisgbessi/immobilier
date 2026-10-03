import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { daysBetween } from "@/lib/format";

export async function GET() {
  try {
    const agencyId = await getAgencyId();
    const [tenants, leases, dues] = await Promise.all([
      db.tenant.findMany({ where: { agencyId }, orderBy: { name: "asc" } }),
      db.lease.findMany({ where: { agencyId } }),
      db.due.findMany({ where: { agencyId } }),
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
    const agencyId = await getAgencyId();
    const body = await req.json();
    if (!body.name) return NextResponse.json({ error: "Le nom est requis" }, { status: 400 });
    const tenant = await db.tenant.create({
      data: {
        agencyId, name: String(body.name), type: body.type || "INDIVIDUAL",
        email: body.email || null, phone: body.phone || null,
        idNumber: body.idNumber || null, profession: body.profession || null,
        employer: body.employer || null, guarantor: body.guarantor || null,
        address: body.address || null, notes: body.notes || null,
      },
    });
    return NextResponse.json({ id: tenant.id }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
