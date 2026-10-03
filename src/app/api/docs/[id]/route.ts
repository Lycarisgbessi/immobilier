import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { id } = await params;
  const doc = await db.doc.findUnique({ where: { id } });
  if (!doc) return NextResponse.json({ error: "Document introuvable" }, { status: 404 });
  if (!doc.dataUrl) return NextResponse.json({ error: "Fichier non stocké" }, { status: 404 });
  return NextResponse.json({ dataUrl: doc.dataUrl, mimeType: doc.mimeType, fileName: doc.fileName });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    await db.doc.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
