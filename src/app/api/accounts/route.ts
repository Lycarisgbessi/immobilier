import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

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
    if (!body.name) return NextResponse.json({ error: "Le nom est requis" }, { status: 400 });
    const account = await db.account.create({
      data: {
        agencyId, name: String(body.name),
        type: body.type || "CASH",
        balance: Number(body.balance) || 0,
      },
    });
    await writeAudit(db, {
      action: "CREATE",
      entity: "Account",
      entityId: account.id,
      label: String(body.name),
      details: { type: account.type, balance: account.balance },
    });
    return NextResponse.json({ id: account.id }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
