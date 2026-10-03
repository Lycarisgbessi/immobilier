import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";

export async function GET() {
  try {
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
    return NextResponse.json({ id: account.id }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
