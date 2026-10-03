import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getScope } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

type Params = { params: Promise<{ id: string; photoId: string }> };

/** Légende / ordre d'une photo (personnel uniquement). */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isStaff(user.role)) {
      return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
    }
    const { id, photoId } = await params;
    const { agencyId } = await getScope();
    const photo = await db.propertyPhoto.findFirst({ where: { id: photoId, propertyId: id, agencyId } });
    if (!photo) return NextResponse.json({ error: "Photo introuvable" }, { status: 404 });

    const body = await req.json();
    const data: { caption?: string | null; sort?: number } = {};
    if (body.caption !== undefined) {
      data.caption = typeof body.caption === "string" && body.caption.trim() ? body.caption.trim().slice(0, 200) : null;
    }
    if (body.sort !== undefined) {
      const sort = Number(body.sort);
      if (!Number.isInteger(sort) || sort < 0) {
        return NextResponse.json({ error: "Ordre invalide" }, { status: 400 });
      }
      data.sort = sort;
    }
    if (Object.keys(data).length === 0) return NextResponse.json({ ok: true });
    await db.propertyPhoto.update({ where: { id: photo.id }, data });
    await writeAudit(db, {
      action: "UPDATE",
      entity: "PropertyPhoto",
      entityId: photo.id,
      details: { fields: Object.keys(data) },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour de la photo" }, { status: 500 });
  }
}

/** Supprime une photo de la galerie (personnel uniquement). */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isStaff(user.role)) {
      return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
    }
    const { id, photoId } = await params;
    const { agencyId } = await getScope();
    const photo = await db.propertyPhoto.findFirst({
      where: { id: photoId, propertyId: id, agencyId },
      select: { id: true, property: { select: { name: true } } },
    });
    if (!photo) return NextResponse.json({ error: "Photo introuvable" }, { status: 404 });
    await db.propertyPhoto.delete({ where: { id: photo.id } });
    await writeAudit(db, {
      action: "DELETE",
      entity: "PropertyPhoto",
      entityId: photo.id,
      label: `Photo — ${photo.property.name}`,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression de la photo" }, { status: 500 });
  }
}
