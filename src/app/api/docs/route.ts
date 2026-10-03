import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";

const MAX_INLINE = 1_200_000; // ~1,2 Mo stocké inline (démo)

export async function GET(req: NextRequest) {
  try {
    const agencyId = await getAgencyId();
    const propertyId = req.nextUrl.searchParams.get("propertyId");
    const docs = await db.doc.findMany({
      where: { agencyId, ...(propertyId ? { propertyId } : {}) },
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
    const agencyId = await getAgencyId();
    const body = await req.json();
    if (!body.name) return NextResponse.json({ error: "Le nom est requis" }, { status: 400 });
    let dataUrl: string | null = null;
    if (body.fileData) {
      dataUrl = body.fileData.length > MAX_INLINE ? null : body.fileData;
    }
    const doc = await db.doc.create({
      data: {
        agencyId,
        propertyId: body.propertyId || null,
        name: String(body.name),
        category: body.category || "OTHER",
        fileName: body.fileName || null,
        mimeType: body.mimeType || null,
        size: body.size ? Number(body.size) : null,
        dataUrl,
        docDate: body.docDate ? new Date(body.docDate) : null,
        expiryDate: body.expiryDate ? new Date(body.expiryDate) : null,
        tags: body.tags || null,
        comment: body.comment || null,
      },
    });
    return NextResponse.json({ id: doc.id, fileStored: !!dataUrl }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de dépôt" }, { status: 500 });
  }
}
