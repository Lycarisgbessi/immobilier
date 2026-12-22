import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { transaction, createTxWithBalance } from "@/lib/treasury";
import { refreshParentRentalStatus } from "@/lib/property-status";
import { LEASE_STATUS } from "@/lib/constants";
import { bounded } from "@/lib/validate";

type Params = { params: Promise<{ id: string }> };

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

function errorResponse(e: unknown): NextResponse {
  if (e instanceof PeriodLockedError) {
    return NextResponse.json(
      { error: e.message, code: "PERIOD_LOCKED", lockedUntil: e.lockedUntil.toISOString() },
      { status: 409 }
    );
  }
  if (e instanceof BusinessError) {
    return NextResponse.json({ error: e.message }, { status: e.status });
  }
  console.error(e);
  return NextResponse.json({ error: "Erreur de traitement" }, { status: 500 });
}

/** Filtre de périmètre propriétaire sur le bien du bail (biens possédés + unités). */
function ownerScope(ownerId: string | null) {
  return ownerId ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } } : {};
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const { agencyId, ownerId } = await getScope();
    const l = await db.lease.findFirst({
      where: { id, agencyId, ...ownerScope(ownerId) },
      include: { tenant: true, property: { select: { name: true, parentId: true } } },
    });
    if (!l) return NextResponse.json({ error: "Bail introuvable" }, { status: 404 });
    const dues = await db.due.findMany({ where: { leaseId: id, agencyId }, orderBy: { dueDate: "asc" } });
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
        depositReturnedAt: l.depositReturnedAt,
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
    const guard = await requireStaff();
    if (guard) return guard;

    const { id } = await params;
    const agencyId = await getAgencyId();
    const body = await req.json();

    // — Restitution de caution : sortie de trésorerie + date de restitution —
    if (body.action === "return_deposit") {
      const lease = await db.lease.findFirst({
        where: { id, agencyId },
        include: { tenant: { select: { name: true } } },
      });
      if (!lease) throw new BusinessError("Bail introuvable", 404);
      if (lease.deposit <= 0) {
        throw new BusinessError("Ce bail n'a pas de caution enregistrée");
      }
      if (lease.depositReturnedAt) {
        throw new BusinessError("La caution a déjà été restituée", 409);
      }

      const now = new Date();
      try {
        await assertUnlocked(now);
      } catch (e) {
        if (e instanceof PeriodLockedError) throw e;
        throw e;
      }

      // Premier compte de type CASH de l'agence, sinon premier compte (espèces par défaut)
      const accounts = await db.account.findMany({ where: { agencyId }, orderBy: { name: "asc" } });
      const account = accounts.find((a) => a.type === "CASH") ?? accounts[0] ?? null;

      const { txId, depositReturnedAt } = await transaction(db, async (tx) => {
        const txRow = await createTxWithBalance(tx, {
          agencyId,
          propertyId: lease.propertyId,
          accountId: account?.id ?? null,
          type: "OUT",
          category: "AUTRE",
          label: `Restitution de caution — ${lease.tenant?.name ?? "locataire"}`,
          amount: lease.deposit,
          currency: lease.currency || "GNF",
          date: now,
          refType: "OTHER",
          refId: lease.id,
          notes: `Restitution de la caution du bail ${lease.id}`,
        });
        const updated = await tx.lease.update({
          where: { id: lease.id },
          data: { depositReturnedAt: now },
        });
        return { txId: txRow.id, depositReturnedAt: updated.depositReturnedAt };
      });

      await writeAudit(db, {
        action: "UPDATE",
        entity: "Lease",
        entityId: lease.id,
        label: `Restitution de caution ${lease.deposit.toLocaleString("fr-FR")} GNF`,
        details: { tenant: lease.tenant?.name ?? null, txId },
      });
      return NextResponse.json({ ok: true, depositReturnedAt, txId });
    }

    // — Mise à jour classique (statut, clauses, notes) —
    const data: Record<string, unknown> = {};
    if (body.status) {
      const status = String(body.status);
      if (!(LEASE_STATUS as Record<string, string>)[status]) {
        throw new BusinessError("Valeur invalide pour « Statut »");
      }
      data.status = status;
    }
    if (body.clauses !== undefined) data.clauses = bounded(body.clauses, 5000);
    if (body.notes !== undefined) data.notes = bounded(body.notes, 1000);
    if (Object.keys(data).length === 0) return NextResponse.json({ ok: true });

    const lease = await db.lease.findFirst({
      where: { id, agencyId },
      select: { id: true, propertyId: true, status: true },
    });
    if (!lease) throw new BusinessError("Bail introuvable", 404);

    await db.lease.updateMany({ where: { id, agencyId }, data: data as never });

    if (data.status) {
      if (data.status === "TERMINATED" || data.status === "ENDED") {
        // Le bien n'est libéré que si AUCUN autre bail actif ne le couvre
        const otherActive = await db.lease.count({
          where: { propertyId: lease.propertyId, agencyId, status: "ACTIVE", id: { not: id } },
        });
        if (otherActive === 0) {
          await db.property.updateMany({
            where: { id: lease.propertyId, agencyId },
            data: { status: "AVAILABLE" },
          });
        }
        // Les échéances futures non payées sont annulées (supprimées)
        await db.due.deleteMany({ where: { leaseId: id, status: "UPCOMING", agencyId } });
      }
      // Statut du parent (immeuble) recalculé après changement d'occupation
      await refreshParentRentalStatus(db, agencyId, lease.propertyId);
      await writeAudit(db, {
        action: "STATUS",
        entity: "Lease",
        entityId: id,
        label: `Bail → ${String(data.status)}`,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
