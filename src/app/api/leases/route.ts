import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { transaction } from "@/lib/treasury";
import { getAgencyId, getScope, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { optionalEnum, bounded, requirePositiveAmount, parseFlexibleDate } from "@/lib/validate";
import { refreshParentRentalStatus } from "@/lib/property-status";
import { LEASE_STATUS, LEASE_FREQUENCIES, RENEWAL_MODES } from "@/lib/constants";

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
    if (!body.propertyId || !body.tenantId) {
      throw new BusinessError("Bien et locataire requis");
    }
    const startDate = parseFlexibleDate(body.startDate);
    const endDate = parseFlexibleDate(body.endDate);
    if (!startDate || !endDate) throw new BusinessError("Dates du bail requises");
    if (endDate <= startDate) {
      throw new BusinessError("La date de fin doit suivre la date de début");
    }
    const frequency = optionalEnum(LEASE_FREQUENCIES, body.frequency, "Périodicité") ?? "MONTHLY";
    const renewal = optionalEnum(RENEWAL_MODES, body.renewal, "Renouvellement") ?? "TACIT";
    const leaseStatus = optionalEnum(LEASE_STATUS, body.status, "Statut") ?? "ACTIVE";
    const dueDay = Math.max(1, Math.min(28, Number(body.dueDay) || 1));
    const rentAmount = requirePositiveAmount(body.rentAmount, "Loyer");
    const chargesAmount = Math.max(0, Number(body.chargesAmount) || 0);
    const deposit = Math.max(0, Number(body.deposit) || 0);
    const advance = Math.max(0, Number(body.advance) || 0);

    // Verrouillage de période : pas de bail antidaté avant la période verrouillée
    try {
      await assertUnlocked(startDate);
    } catch (e) {
      if (e instanceof PeriodLockedError) {
        return NextResponse.json(
          { error: e.message, code: "PERIOD_LOCKED", lockedUntil: e.lockedUntil.toISOString() },
          { status: 409 }
        );
      }
      throw e;
    }

    // Le bien doit exister dans cette agence et ne pas avoir déjà un bail actif
    const property = await db.property.findFirst({
      where: { id: body.propertyId, agencyId },
      select: { id: true, name: true },
    });
    if (!property) throw new BusinessError("Bien introuvable", 404);
    const activeLease = await db.lease.findFirst({
      where: { propertyId: body.propertyId, agencyId, status: "ACTIVE" },
      select: { id: true },
    });
    if (activeLease && leaseStatus === "ACTIVE") {
      throw new BusinessError(
        "Ce bien a déjà un bail actif — résiliez-le ou choisissez une autre unité.",
        409
      );
    }
    const tenant = await db.tenant.findFirst({
      where: { id: body.tenantId, agencyId },
      select: { id: true, name: true },
    });
    if (!tenant) throw new BusinessError("Locataire introuvable", 404);

    const { lease, duesCreated } = await transaction(db, async (tx) => {
      const lease = await tx.lease.create({
        data: {
          agencyId, propertyId: body.propertyId, tenantId: body.tenantId,
          startDate, endDate, renewal,
          rentAmount, chargesAmount,
          currency: body.currency || "GNF", frequency, dueDay,
          deposit, advance,
          chargesIncluded: !!body.chargesIncluded,
          clauses: bounded(body.clauses, 5000),
          status: leaseStatus,
          notes: bounded(body.notes, 1000),
        },
      });

      // Mise à jour du statut du bien / de l'unité (scoped agence)
      if (leaseStatus === "ACTIVE") {
        await tx.property.updateMany({
          where: { id: body.propertyId, agencyId },
          data: { status: "RENTED" },
        });
      }

      // Génération de l'échéancier (jusqu'à la fin du bail, borné, anti-doublon)
      const step = frequency === "MONTHLY" ? 1 : frequency === "QUARTERLY" ? 3 : 12;
      const duesData: {
        agencyId: string; leaseId: string; propertyId: string; tenantId: string;
        dueDate: Date; amount: number; status: string;
      }[] = [];
      const now = new Date();
      const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), dueDay);
      if (cursor < startDate) cursor.setMonth(cursor.getMonth() + step);
      let guardCount = 0;
      while (cursor <= endDate && guardCount < 240) {
        const isPast = cursor < now;
        duesData.push({
          agencyId, leaseId: lease.id, propertyId: body.propertyId, tenantId: body.tenantId,
          dueDate: new Date(cursor), amount: rentAmount,
          status: isPast ? "LATE" : "UPCOMING",
        });
        cursor.setMonth(cursor.getMonth() + step);
        guardCount++;
      }
      if (duesData.length) {
        // skipDuplicates : deux créations concurrentes du même bail ne doublent pas
        // les échéances — non supporté par SQLite (édition Bureau) → conditionnel
        const skipDup = !/^file:/i.test(process.env.DATABASE_URL ?? "");
        await tx.due.createMany({
          data: duesData,
          ...(skipDup ? { skipDuplicates: true } : {}),
        } as any);
      }
      return { lease, duesCreated: duesData.length };
    });

    // Statut du parent (immeuble) recalculé : PARTIALLY_RENTED dynamique
    await refreshParentRentalStatus(db, agencyId, body.propertyId);

    await writeAudit(db, {
      action: "CREATE",
      entity: "Lease",
      entityId: lease.id,
      label: `${property?.name ?? "Bien"} — ${tenant?.name ?? "locataire"}`,
      details: { rentAmount, duesCreated, status: leaseStatus },
    });

    return NextResponse.json({ id: lease.id, duesCreated }, { status: 201 });
  } catch (e) {
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de création du bail" }, { status: 500 });
  }
}
