import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const agencyId = await getAgencyId();
    const body = await req.json();
    if (body.status) {
      await db.charge.updateMany({ where: { id, agencyId }, data: { status: body.status } });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    await db.charge.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
