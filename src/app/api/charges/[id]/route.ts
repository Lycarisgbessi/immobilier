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

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const { id } = await params;
    const agencyId = await getAgencyId();
    const body = await req.json();
    if (!body.status) return NextResponse.json({ ok: true });

    const charge = await db.charge.findFirst({ where: { id, agencyId } });
    if (!charge) return NextResponse.json({ error: "Charge introuvable" }, { status: 404 });
    if (charge.status === body.status) return NextResponse.json({ ok: true });

    // Verrouillage de période : la sortie de trésorerie associée serait datée
    // de la charge (ou d'aujourd'hui si future)
    try {
      await assertUnlocked(charge.date > new Date() ? new Date() : charge.date);
    } catch (e) {
      const lr = lockedResponse(e);
      if (lr) return lr;
      throw e;
    }

    await db.$transaction(async (tx) => {
      await tx.charge.update({ where: { id: charge.id }, data: { status: body.status } });
      if (body.status === "PAID") {
        // Passage à payée → sortie de trésorerie (une seule fois)
        const existing = await tx.tx.findFirst({
          where: { refType: "CHARGE", refId: charge.id, agencyId },
        });
        if (!existing) {
          await tx.tx.create({
            data: {
              agencyId, propertyId: charge.propertyId, type: "OUT",
              category: charge.category, label: charge.label,
              amount: charge.amount * (charge.rate || 1), currency: "GNF",
              date: charge.date > new Date() ? new Date() : charge.date,
              refType: "CHARGE", refId: charge.id,
            },
          });
        }
      } else if (body.status === "TO_PAY") {
        // Retour à « à payer » → on retire la sortie de trésorerie associée
        await tx.tx.deleteMany({ where: { refType: "CHARGE", refId: charge.id, agencyId } });
      }
    });

    await writeAudit(db, {
      action: "UPDATE",
      entity: "Charge",
      entityId: charge.id,
      label: charge.label,
      details: { status: body.status },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const lr = lockedResponse(e);
    if (lr) return lr;
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const { id } = await params;
    const agencyId = await getAgencyId();
    const charge = await db.charge.findFirst({ where: { id, agencyId } });
    if (!charge) return NextResponse.json({ error: "Charge introuvable" }, { status: 404 });
    await db.$transaction(async (tx) => {
      // Les mouvements liés à cette charge sont supprimés avec elle (pas de mouvement fantôme)
      await tx.tx.deleteMany({ where: { refType: "CHARGE", refId: charge.id, agencyId } });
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
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
