import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getScope } from "@/lib/agency";
import { isSafeDocumentDataUrl, mimeFromDataUrl } from "@/lib/validate";

type Params = { params: Promise<{ id: string; photoId: string }> };

/**
 * Binaire d'une photo de bien — servi en tant qu'image (jamais html/svg),
 * cloisonné au périmètre propriétaire, cacheable par le navigateur.
 * C'est l'URL à utiliser dans <img src> : plus aucun dataUrl dans les listes.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id, photoId } = await params;
    const { agencyId, ownerId } = await getScope();
    const property = await db.property.findFirst({
      where: { id, agencyId },
      select: { id: true, ownerId: true },
    });
    if (!property || (ownerId && property.ownerId !== ownerId)) {
      return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });
    }
    const photo = await db.propertyPhoto.findFirst({
      where: { id: photoId, propertyId: id, agencyId },
      select: { dataUrl: true },
    });
    if (!photo?.dataUrl || !isSafeDocumentDataUrl(photo.dataUrl)) {
      return NextResponse.json({ error: "Photo introuvable" }, { status: 404 });
    }
    const base64 = photo.dataUrl.split(",")[1] ?? "";
    const bytes = Buffer.from(base64, "base64");
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": mimeFromDataUrl(photo.dataUrl) ?? "application/octet-stream",
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement de la photo" }, { status: 500 });
  }
}
