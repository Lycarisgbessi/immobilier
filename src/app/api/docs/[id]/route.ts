import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { isSafeDocumentDataUrl } from "@/lib/validate";

type Params = { params: Promise<{ id: string }> };

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const { agencyId, ownerId } = await getScope();
    // Cloisonnement propriétaire : document rattaché à ses biens (ou unités)
    const doc = await db.doc.findFirst({
      where: {
        id,
        agencyId,
        ...(ownerId
          ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } }
          : {}),
      },
    });
    if (!doc) return NextResponse.json({ error: "Document introuvable" }, { status: 404 });
    if (!doc.dataUrl) return NextResponse.json({ error: "Fichier non stocké" }, { status: 404 });
    // Défense en profondeur (anti-XSS) : un contenu stocké avant durcissement
    // et hors whitelist n'est jamais servi — le client proposera le téléchargement.
    if (!isSafeDocumentDataUrl(doc.dataUrl)) {
      return NextResponse.json(
        { error: "Type de fichier non autorisé — téléchargement bloqué" },
        { status: 415 }
      );
    }
    return NextResponse.json({ dataUrl: doc.dataUrl, mimeType: doc.mimeType, fileName: doc.fileName });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const { id } = await params;
    const agencyId = await getAgencyId();
    const doc = await db.doc.findFirst({ where: { id, agencyId }, select: { name: true } });
    const res = await db.doc.deleteMany({ where: { id, agencyId } });
    if (res.count === 0) return NextResponse.json({ error: "Document introuvable" }, { status: 404 });
    await writeAudit(db, {
      action: "DELETE",
      entity: "Doc",
      entityId: id,
      label: doc?.name ?? null,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
