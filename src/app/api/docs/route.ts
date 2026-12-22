import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import {
  optionalEnum, bounded, boundedRequired, isSafeDocumentDataUrl, mimeFromDataUrl, parseFlexibleDate, readJson,
} from "@/lib/validate";
import { DOC_CATEGORIES } from "@/lib/constants";

const MAX_INLINE = 1_200_000; // ~1,2 Mo stocké inline (démo)

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

export async function GET(req: NextRequest) {
  try {
    const { agencyId, ownerId } = await getScope();
    const propertyId = req.nextUrl.searchParams.get("propertyId");
    const docs = await db.doc.findMany({
      where: { agencyId, ...(ownerId ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } } : {}), ...(propertyId ? { propertyId } : {}) },
      orderBy: { createdAt: "desc" },
      include: { property: { select: { name: true } } },
    });
    return NextResponse.json({
      docs: docs.map((d) => ({
        id: d.id, propertyId: d.propertyId, propertyName: d.property?.name ?? null,
        name: d.name, category: d.category, fileName: d.fileName, mimeType: d.mimeType,
        size: d.size, hasFile: !!d.dataUrl, docDate: d.docDate, expiryDate: d.expiryDate,
        tags: d.tags, comment: d.comment, createdAt: d.createdAt,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement des documents" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const agencyId = await getAgencyId();
    // readJson : JSON invalide → 400 ; corps trop volumineux → 413 (jamais 500)
    const body = await readJson(req, 2_000_000);
    const name = boundedRequired(body.name, "Le nom du document", 200);

    // Référence bien vérifiée (sinon violation FK → 500)
    let propertyId: string | null = null;
    if (body.propertyId) {
      const prop = await db.property.findFirst({
        where: { id: String(body.propertyId), agencyId },
        select: { id: true },
      });
      if (!prop) throw new BusinessError("Bien introuvable", 404);
      propertyId = prop.id;
    }

    let dataUrl: string | null = null;
    let mimeType: string | null = bounded(body.mimeType, 120);
    if (typeof body.fileData === "string" && body.fileData) {
      if (body.fileData.length > MAX_INLINE) {
        // Trop volumineux : métadonnées seules (comportement historique assumé)
        dataUrl = null;
      } else if (!isSafeDocumentDataUrl(body.fileData)) {
        // Type non autorisé (html/svg/exécutable…) : refus franc, jamais stocké
        throw new BusinessError(
          "Type de fichier non autorisé — seuls les images (png, jpeg, webp, gif) et les PDF sont acceptés",
          415
        );
      } else {
        dataUrl = body.fileData;
        // Le MIME stocké dérive du dataUrl (source de vérité), jamais du client
        mimeType = mimeFromDataUrl(body.fileData);
      }
    }

    const doc = await db.doc.create({
      data: {
        agencyId,
        propertyId,
        name,
        category: optionalEnum(DOC_CATEGORIES, body.category, "Catégorie") ?? "OTHER",
        fileName: bounded(body.fileName, 255),
        mimeType,
        size: body.size ? Math.max(0, Number(body.size) || 0) : null,
        dataUrl,
        docDate: parseFlexibleDate(body.docDate),
        expiryDate: parseFlexibleDate(body.expiryDate),
        tags: bounded(body.tags, 200),
        comment: bounded(body.comment, 1000),
      },
    });
    await writeAudit(db, {
      action: "CREATE",
      entity: "Doc",
      entityId: doc.id,
      label: name,
      details: { propertyId, category: doc.category, fileStored: !!dataUrl },
    });
    return NextResponse.json({ id: doc.id, fileStored: !!dataUrl }, { status: 201 });
  } catch (e) {
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de dépôt" }, { status: 500 });
  }
}
