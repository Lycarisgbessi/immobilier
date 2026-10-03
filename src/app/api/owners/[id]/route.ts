import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const agencyId = await getAgencyId();
    const body = await req.json();
    const data: Record<string, unknown> = {};
    for (const f of ["name", "type", "email", "phone", "address", "notes"]) {
      if (body[f] !== undefined) data[f] = body[f] || null;
    }
    await db.owner.updateMany({ where: { id, agencyId }, data: data as never });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const count = await db.property.count({ where: { ownerId: id } });
    if (count > 0) {
      return NextResponse.json({ error: "Ce propriétaire possède des biens." }, { status: 409 });
    }
    await db.owner.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
