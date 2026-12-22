import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { getSessionUser, isAdmin, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { optionalEnum, bounded } from "@/lib/validate";
import { OWNER_TYPES } from "@/lib/constants";

type Params = { params: Promise<{ id: string }> };

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

async function requireAdmin(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isAdmin(user.role)) {
    return NextResponse.json({ error: "Action réservée aux administrateurs" }, { status: 403 });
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
    const data: Record<string, unknown> = {};
    const name = bounded(body.name, 200);
    if (name) data.name = name;
    const type = optionalEnum(OWNER_TYPES, body.type, "Type");
    if (type) data.type = type;
    for (const [f, max] of [["email", 200], ["phone", 40], ["address", 300], ["notes", 2000]] as const) {
      if (body[f] !== undefined) data[f] = bounded(body[f], max);
    }
    if (Object.keys(data).length === 0) return NextResponse.json({ ok: true });
    const res = await db.owner.updateMany({ where: { id, agencyId }, data: data as never });
    if (res.count === 0) throw new BusinessError("Propriétaire introuvable", 404);
    await writeAudit(db, {
      action: "UPDATE",
      entity: "Owner",
      entityId: id,
      label: String(data.name ?? "Propriétaire"),
      details: { fields: Object.keys(data) },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = await requireAdmin();
    if (guard) return guard;

    const { id } = await params;
    const agencyId = await getAgencyId();
    const count = await db.property.count({ where: { ownerId: id, agencyId } });
    if (count > 0) {
      return NextResponse.json({ error: "Ce propriétaire possède des biens." }, { status: 409 });
    }
    const o = await db.owner.findFirst({ where: { id, agencyId }, select: { name: true } });
    const res = await db.owner.deleteMany({ where: { id, agencyId } });
    if (res.count === 0) return NextResponse.json({ error: "Propriétaire introuvable" }, { status: 404 });
    await writeAudit(db, {
      action: "DELETE",
      entity: "Owner",
      entityId: id,
      label: o?.name ?? null,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
