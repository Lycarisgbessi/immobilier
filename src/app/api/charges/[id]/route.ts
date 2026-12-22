import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { transaction, createTxWithBalance, deleteTxWithBalance } from "@/lib/treasury";

type Params = { params: Promise<{ id: string }> };

const CHARGE_STATUS = ["TO_PAY", "PAID"] as const;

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

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const { id } = await params;
    const agencyId = await getAgencyId();
    const body = await req.json();
    if (!body.status) return NextResponse.json({ ok: true });

    const status = String(body.status);
    if (!(CHARGE_STATUS as readonly string[]).includes(status)) {
      throw new BusinessError("Valeur invalide pour « Statut »");
    }

    const charge = await db.charge.findFirst({ where: { id, agencyId } });
    if (!charge) throw new BusinessError("Charge introuvable", 404);
    if (charge.status === status) return NextResponse.json({ ok: true });

    // Verrouillage de période : la sortie de trésorerie associée serait datée
    // de la charge (ou d'aujourd'hui si future)
    try {
      await assertUnlocked(charge.date > new Date() ? new Date() : charge.date);
    } catch (e) {
      const lr = errorResponse(e) as NextResponse | null;
      if (lr && lr.status === 409) return lr;
      if (lr) return lr;
      throw e;
    }

    await transaction(db, async (tx) => {
      await tx.charge.update({ where: { id: charge.id }, data: { status } });
      if (status === "PAID") {
        // Passage à payée → sortie de trésorerie (une seule fois), solde ajusté
        const existing = await tx.tx.findFirst({
          where: { refType: "CHARGE", refId: charge.id, agencyId },
        });
        if (!existing) {
          await createTxWithBalance(tx, {
            agencyId,
            propertyId: charge.propertyId,
            accountId: null,
            type: "OUT",
            category: charge.category,
            label: charge.label,
            amount: charge.amount * (charge.rate || 1),
            currency: "GNF",
            date: charge.date > new Date() ? new Date() : charge.date,
            refType: "CHARGE",
            refId: charge.id,
          });
        }
      } else {
        // Retour à « à payer » → sortie de trésorerie retirée ET solde restauré
        await deleteTxWithBalance(tx, { agencyId, refType: "CHARGE", refId: charge.id });
      }
    });

    await writeAudit(db, {
      action: "UPDATE",
      entity: "Charge",
      entityId: charge.id,
      label: charge.label,
      details: { status },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const { id } = await params;
    const agencyId = await getAgencyId();
    const charge = await db.charge.findFirst({ where: { id, agencyId } });
    if (!charge) throw new BusinessError("Charge introuvable", 404);
    await transaction(db, async (tx) => {
      // Les mouvements liés sont supprimés avec restauration des soldes
      await deleteTxWithBalance(tx, { agencyId, refType: "CHARGE", refId: charge.id });
      await tx.charge.delete({ where: { id: charge.id } });
    });
    await writeAudit(db, {
      action: "DELETE",
      entity: "Charge",
      entityId: charge.id,
      label: charge.label,
      details: { amount: charge.amount },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
