import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

export async function GET(req: NextRequest) {
  try {
    const { agencyId, ownerId } = await getScope();
    const status = req.nextUrl.searchParams.get("status");
    // Cloisonnement propriétaire : un compte OWNER ne voit que les baux de ses biens
    // (ou des unités rattachées à ses immeubles)
    const of = ownerId
      ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } }
      : {};
    const [leases, dues] = await Promise.all([
      db.lease.findMany({
        where: { agencyId, ...of, ...(status ? { status } : {}) },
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
    const guard = await requireStaff();
    if (guard) return guard;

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
    if (!Number.isFinite(rentAmount) || rentAmount <= 0) {
      return NextResponse.json({ error: "Loyer invalide" }, { status: 400 });
    }

    // Le bien doit exister dans cette agence et ne pas avoir déjà un bail actif
    const property = await db.property.findFirst({
      where: { id: body.propertyId, agencyId },
      select: { id: true, name: true },
    });
    if (!property) return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });
    const activeLease = await db.lease.findFirst({
      where: { propertyId: body.propertyId, agencyId, status: "ACTIVE" },
      select: { id: true },
    });
    if (activeLease && (body.status || "ACTIVE") === "ACTIVE") {
      return NextResponse.json(
        { error: "Ce bien a déjà un bail actif — résiliez-le ou choisissez une autre unité." },
        { status: 409 }
      );
    }
    const tenant = await db.tenant.findFirst({
      where: { id: body.tenantId, agencyId },
      select: { id: true, name: true },
    });
    if (!tenant) return NextResponse.json({ error: "Locataire introuvable" }, { status: 404 });

    const leaseStatus = body.status || "ACTIVE";

    const { lease, duesCreated } = await db.$transaction(async (tx) => {
      const lease = await tx.lease.create({
        data: {
          agencyId, propertyId: body.propertyId, tenantId: body.tenantId,
          startDate, endDate, renewal: body.renewal || "TACIT",
          rentAmount, chargesAmount: Number(body.chargesAmount) || 0,
          currency: body.currency || "GNF", frequency, dueDay,
          deposit: Number(body.deposit) || 0, advance: Number(body.advance) || 0,
          chargesIncluded: !!body.chargesIncluded, clauses: body.clauses || null,
          status: leaseStatus, notes: body.notes || null,
        },
      });

      // Mise à jour du statut du bien / de l'unité (scoped agence)
      if (leaseStatus === "ACTIVE") {
        await tx.property.updateMany({
          where: { id: body.propertyId, agencyId },
          data: { status: "RENTED" },
        });
      }

      // Génération de l'échéancier (jusqu'à la fin du bail, borné)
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
        await tx.due.createMany({ data: duesData });
      }
      return { lease, duesCreated: duesData.length };
    });

    await writeAudit(db, {
      action: "CREATE",
      entity: "Lease",
      entityId: lease.id,
      label: `${property?.name ?? "Bien"} — ${tenant?.name ?? "locataire"}`,
      details: { rentAmount, duesCreated, status: leaseStatus },
    });

    return NextResponse.json({ id: lease.id, duesCreated }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de création du bail" }, { status: 500 });
  }
}
