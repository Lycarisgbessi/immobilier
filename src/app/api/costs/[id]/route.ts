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

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const { id } = await params;
    const agencyId = await getAgencyId();
    const cost = await db.cost.findFirst({ where: { id, agencyId } });
    if (!cost) return NextResponse.json({ error: "Coût introuvable" }, { status: 404 });

    // Verrouillage de période : coût d'une période clôturée non supprimable
    try {
      await assertUnlocked(cost.date);
    } catch (e) {
      const lr = lockedResponse(e);
      if (lr) return lr;
      throw e;
    }

    await db.$transaction(async (tx) => {
      // Les mouvements liés à ce coût sont supprimés avec lui (pas de mouvement fantôme)
      await tx.tx.deleteMany({ where: { refType: "COST", refId: cost.id, agencyId } });
      await tx.cost.delete({ where: { id: cost.id } });
    });
    await writeAudit(db, {
      action: "DELETE",
      entity: "Cost",
      entityId: cost.id,
      label: cost.label,
      details: { amount: cost.amount },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const lr = lockedResponse(e);
    if (lr) return lr;
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
