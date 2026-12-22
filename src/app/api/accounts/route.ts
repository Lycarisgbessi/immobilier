import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { optionalEnum, bounded, boundedRequired } from "@/lib/validate";
import { transaction, createOpeningTx } from "@/lib/treasury";
import { ACCOUNT_TYPES } from "@/lib/constants";

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

export async function GET() {
  try {
    // Les soldes bancaires de l'agence sont réservés au personnel
    const guard = await requireStaff();
    if (guard) return guard;
    const agencyId = await getAgencyId();
    const accounts = await db.account.findMany({
      where: { agencyId },
      orderBy: { name: "asc" },
    });
    return NextResponse.json({ accounts });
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
    const name = boundedRequired(body.name, "Le nom du compte", 200);
    const type = optionalEnum(ACCOUNT_TYPES, body.type, "Type de compte") ?? "CASH";
    // Un solde initial négatif est possible (découvert) — mais doit rester fini
    const balance = Number(body.balance) || 0;
    if (!Number.isFinite(balance)) throw new BusinessError("Solde invalide");

    // Compte + mouvement de solde d'ouverture dans la même transaction :
    // l'invariant « solde = Σ mouvements » est préservé dès la création.
    const account = await transaction(db, async (tx) => {
      const created = await tx.account.create({
        data: { agencyId, name, type, balance },
      });
      if (balance !== 0) {
        await createOpeningTx(tx, { agencyId, accountId: created.id, balance });
      }
      return created;
    });
    await writeAudit(db, {
      action: "CREATE",
      entity: "Account",
      entityId: account.id,
      label: name,
      details: { type: account.type, balance: account.balance },
    });
    return NextResponse.json({ id: account.id }, { status: 201 });
  } catch (e) {
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
