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
    const tx = await db.tx.findFirst({ where: { id, agencyId } });
    if (!tx) return NextResponse.json({ error: "Mouvement introuvable" }, { status: 404 });

    // Verrouillage de période : on ne supprime pas un mouvement d'une période clôturée
    try {
      await assertUnlocked(tx.date);
    } catch (e) {
      const lr = lockedResponse(e);
      if (lr) return lr;
      throw e;
    }

    await db.$transaction(async (t) => {
      // Les mouvements liés à des opérations (loyer, coût, charge, vente) sont traçables mais supprimables en démo
      await t.tx.delete({ where: { id } });
      if (tx.accountId) {
        await t.account.update({
          where: { id: tx.accountId },
          data: { balance: { decrement: tx.type === "IN" ? tx.amount : -tx.amount } },
        });
      }
    });
    await writeAudit(db, {
      action: "DELETE",
      entity: "Tx",
      entityId: tx.id,
      label: tx.label,
      details: { type: tx.type, amount: tx.amount },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const lr = lockedResponse(e);
    if (lr) return lr;
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
