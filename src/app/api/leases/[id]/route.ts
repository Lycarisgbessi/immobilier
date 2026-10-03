import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

type Params = { params: Promise<{ id: string }> };

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

function lockedResponse(e: unknown): NextResponse | null {
  if (e instanceof PeriodLockedError) {
    return NextResponse.json(
      { error: e.message, code: "PERIOD_LOCKED", lockedUntil: e.lockedUntil.toISOString() },
      { status: 409 }
    );
  }
  return null;
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const agencyId = await getAgencyId();
    const l = await db.lease.findFirst({
      where: { id, agencyId },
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
      if (!lease) return NextResponse.json({ error: "Bail introuvable" }, { status: 404 });
      if (lease.deposit <= 0) {
        return NextResponse.json({ error: "Ce bail n'a pas de caution enregistrée" }, { status: 400 });
      }
      if (lease.depositReturnedAt) {
        return NextResponse.json(
          { error: "La caution a déjà été restituée" },
          { status: 409 }
        );
      }

      const now = new Date();
      try {
        await assertUnlocked(now);
      } catch (e) {
        const lr = lockedResponse(e);
        if (lr) return lr;
        throw e;
      }

      // Premier compte de type CASH de l'agence, sinon premier compte (espèces par défaut)
      const accounts = await db.account.findMany({ where: { agencyId }, orderBy: { name: "asc" } });
      const account = accounts.find((a) => a.type === "CASH") ?? accounts[0] ?? null;

      const { txId, depositReturnedAt } = await db.$transaction(async (tx) => {
        const txRow = await tx.tx.create({
          data: {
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
          },
        });
        if (account) {
          await tx.account.update({
            where: { id: account.id },
            data: { balance: { decrement: lease.deposit } },
          });
        }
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
    if (body.status) data.status = body.status;
    if (body.clauses !== undefined) data.clauses = body.clauses;
    if (body.notes !== undefined) data.notes = body.notes;
    if (Object.keys(data).length === 0) return NextResponse.json({ ok: true });
    const updated = await db.lease.updateMany({ where: { id, agencyId }, data: data as never });
    if (updated.count === 0) {
      return NextResponse.json({ error: "Bail introuvable" }, { status: 404 });
    }
    if (body.status) {
      if (body.status === "TERMINATED" || body.status === "ENDED") {
        const lease = await db.lease.findFirst({ where: { id, agencyId } });
        if (lease) {
          // libère l'unité ; les échéances futures non payées sont annulées (supprimées)
          await db.property.updateMany({
            where: { id: lease.propertyId, agencyId },
            data: { status: "AVAILABLE" },
          });
          await db.due.deleteMany({ where: { leaseId: id, status: "UPCOMING", agencyId } });
        }
      }
      await writeAudit(db, {
        action: "STATUS",
        entity: "Lease",
        entityId: id,
        label: `Bail → ${body.status}`,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}
