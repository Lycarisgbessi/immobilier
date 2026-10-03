import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getScope } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

type Params = { params: Promise<{ id: string }> };

const MAX_DATAURL_CHARS = 4_000_000; // ~3 Mo de binaire en base64

/** Galerie photos d'un bien — visible par tout utilisateur authentifié dans le périmètre. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const { agencyId, ownerId } = await getScope();
    const property = await db.property.findFirst({ where: { id, agencyId } });
    if (!property) return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });
    if (ownerId && property.ownerId !== ownerId) {
      return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });
    }
    const photos = await db.propertyPhoto.findMany({
      where: { propertyId: id, agencyId },
      orderBy: [{ sort: "asc" }, { createdAt: "asc" }],
      select: { id: true, caption: true, sort: true, createdAt: true, dataUrl: true },
    });
    return NextResponse.json({ photos });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement des photos" }, { status: 500 });
  }
}

/** Ajoute une photo (personnel uniquement) — dataUrl image redimensionnée côté client. */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isStaff(user.role)) {
      return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
    }
    const { id } = await params;
    const { agencyId } = await getScope();
    const property = await db.property.findFirst({ where: { id, agencyId } });
    if (!property) return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });

    const body = await req.json();
    const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl : "";
    if (!dataUrl.startsWith("data:image/")) {
      return NextResponse.json({ error: "Fichier image requis (dataUrl)" }, { status: 400 });
    }
    if (dataUrl.length > MAX_DATAURL_CHARS) {
      return NextResponse.json({ error: "Image trop volumineuse (max ~3 Mo)" }, { status: 413 });
    }
    const caption = typeof body.caption === "string" && body.caption.trim() ? body.caption.trim().slice(0, 200) : null;

    const last = await db.propertyPhoto.findFirst({
      where: { propertyId: id, agencyId },
      orderBy: { sort: "desc" },
      select: { sort: true },
    });
    const photo = await db.propertyPhoto.create({
      data: { agencyId, propertyId: id, dataUrl, caption, sort: (last?.sort ?? 0) + 1 },
    });
    await writeAudit(db, {
      action: "CREATE",
      entity: "PropertyPhoto",
      entityId: photo.id,
      label: `Photo — ${property.name}`,
      details: { propertyId: id },
    });
    return NextResponse.json({ id: photo.id, sort: photo.sort }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur d'ajout de la photo" }, { status: 500 });
  }
}
