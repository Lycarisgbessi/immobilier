import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { parseFlexibleDate } from "@/lib/validate";
import { transaction, createTxWithBalance, deleteTxWithBalance } from "@/lib/treasury";

type Params = { params: Promise<{ id: string }> };

function lockedResponse(e: unknown): NextResponse | null {
  if (e instanceof PeriodLockedError) {
    return NextResponse.json(
      { error: e.message, code: "PERIOD_LOCKED", lockedUntil: e.lockedUntil.toISOString() },
      { status: 409 }
    );
  }
  return null;
}

/**
 * Échéance de vente :
 * - {action:"pay", date?, accountId?, reference?} : encaissement → Tx IN (refType SALE)
 *   + solde du compte, dans une transaction ACID (verrouillage de période respecté) ;
 * - {action:"unpay"} : annulation de l'encaissement (supprime le Tx, réajuste le solde) ;
 * - sinon : édition de l'échéance planifiée (dueDate, amount, label).
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isStaff(user.role)) {
      return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
    }
    const { id } = await params;
    const agencyId = await getAgencyId();
    const installment = await db.saleInstallment.findFirst({
      where: { id, agencyId },
      include: { sale: { include: { property: { select: { name: true } } } } },
    });
    if (!installment) return NextResponse.json({ error: "Échéance introuvable" }, { status: 404 });

    const body = await req.json();

    if (body.action === "pay") {
      if (installment.status === "PAID") {
        return NextResponse.json({ error: "Échéance déjà encaissée" }, { status: 409 });
      }
      const date = parseFlexibleDate(body.date) ?? new Date();
      try {
        await assertUnlocked(date);
      } catch (e) {
        const lr = lockedResponse(e);
        if (lr) return lr;
        throw e;
      }
      const label =
        `Encaissement vente — ${installment.sale.property.name}` +
        (installment.label ? ` (${installment.label})` : "");
      const result = await transaction(db, async (tx) => {
        // Encaissement + solde du compte — helper unique (compte validé, 404 sinon)
        const txRow = await createTxWithBalance(tx, {
          agencyId,
          propertyId: installment.sale.propertyId,
          accountId: body.accountId ? String(body.accountId) : null,
          type: "IN",
          category: "VENTE",
          label,
          amount: installment.amount,
          currency: "GNF",
          date,
          refType: "SALE",
          refId: installment.saleId,
          notes:
            [body.reference ? `Réf. ${String(body.reference).slice(0, 120)}` : null, body.notes ? String(body.notes).slice(0, 500) : null]
              .filter(Boolean)
              .join(" — ") || null,
        });
        return tx.saleInstallment.update({
          where: { id: installment.id },
          data: { status: "PAID", paidAt: date, txId: txRow.id },
        });
      });
      await writeAudit(db, {
        action: "PAYMENT",
        entity: "SaleInstallment",
        entityId: installment.id,
        label,
        details: { amount: installment.amount, date: date.toISOString(), saleId: installment.saleId },
      });
      return NextResponse.json({ ok: true, txId: result.txId, paidAt: result.paidAt });
    }

    if (body.action === "unpay") {
      if (installment.status !== "PAID" || !installment.txId) {
        return NextResponse.json({ error: "Cette échéance n'est pas encaissée" }, { status: 409 });
      }
      await transaction(db, async (tx) => {
        // Suppression du mouvement + restauration du solde (helper unique)
        await deleteTxWithBalance(tx, { agencyId, id: installment.txId! });
        await tx.saleInstallment.update({
          where: { id: installment.id },
          data: { status: "PLANNED", paidAt: null, txId: null },
        });
      });
      await writeAudit(db, {
        action: "UPDATE",
        entity: "SaleInstallment",
        entityId: installment.id,
        label: `Encaissement annulé — ${installment.sale.property.name}`,
      });
      return NextResponse.json({ ok: true });
    }

    // Édition d'une échéance planifiée uniquement
    if (installment.status === "PAID") {
      return NextResponse.json(
        { error: "Échéance déjà encaissée — annulez l'encaissement pour la modifier." },
        { status: 409 }
      );
    }
    const data: { dueDate?: Date; amount?: number; label?: string | null } = {};
    if (body.dueDate !== undefined) {
      const d = parseFlexibleDate(body.dueDate);
      if (!d) {
        return NextResponse.json({ error: "Date invalide" }, { status: 400 });
      }
      data.dueDate = d;
    }
    if (body.amount !== undefined) {
      const a = Number(body.amount);
      if (!Number.isFinite(a) || a <= 0) {
        return NextResponse.json({ error: "Montant invalide" }, { status: 400 });
      }
      // La somme planifiée ne peut pas dépasser le prix de vente
      const others = await db.saleInstallment.aggregate({
        where: { saleId: installment.saleId, agencyId, id: { not: installment.id } },
        _sum: { amount: true },
      });
      const plannedOthers = others._sum.amount ?? 0;
      if (plannedOthers + a > installment.sale.salePrice) {
        return NextResponse.json(
          {
            error: `Montant refusé : la somme planifiée dépasserait le prix de vente (déjà planifié ${plannedOthers.toLocaleString("fr-FR")} GNF sur ${installment.sale.salePrice.toLocaleString("fr-FR")} GNF).`,
          },
          { status: 409 }
        );
      }
      data.amount = a;
    }
    if (body.label !== undefined) {
      data.label = typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, 120) : null;
    }
    if (Object.keys(data).length === 0) return NextResponse.json({ ok: true });
    await db.saleInstallment.update({ where: { id: installment.id }, data });
    await writeAudit(db, {
      action: "UPDATE",
      entity: "SaleInstallment",
      entityId: installment.id,
      label: `Échéance vente — ${installment.sale.property.name}`,
      details: { fields: Object.keys(data) },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const lr = lockedResponse(e);
    if (lr) return lr;
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour de l'échéance" }, { status: 500 });
  }
}

/** Supprime une échéance planifiée (les échéances encaissées passent par « unpay »). */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isStaff(user.role)) {
      return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
    }
    const { id } = await params;
    const agencyId = await getAgencyId();
    const installment = await db.saleInstallment.findFirst({
      where: { id, agencyId },
      include: { sale: { include: { property: { select: { name: true } } } } },
    });
    if (!installment) return NextResponse.json({ error: "Échéance introuvable" }, { status: 404 });
    if (installment.status === "PAID") {
      return NextResponse.json(
        { error: "Échéance encaissée — annulez d'abord l'encaissement." },
        { status: 409 }
      );
    }
    await db.saleInstallment.delete({ where: { id: installment.id } });
    await writeAudit(db, {
      action: "DELETE",
      entity: "SaleInstallment",
      entityId: installment.id,
      label: `Échéance vente — ${installment.sale.property.name}`,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression de l'échéance" }, { status: 500 });
  }
}
