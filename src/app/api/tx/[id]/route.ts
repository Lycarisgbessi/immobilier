import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const agencyId = await getAgencyId();
    const tx = await db.tx.findFirst({ where: { id, agencyId } });
    if (!tx) return NextResponse.json({ error: "Mouvement introuvable" }, { status: 404 });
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
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
