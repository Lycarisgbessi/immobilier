import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { getSessionUser, isAdmin } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

/**
 * Demandes de réinitialisation de mot de passe en attente (ADMIN/SUPERADMIN).
 * Sans service e-mail, l'agence lit ici le code à transmettre au demandeur.
 */
export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isAdmin(user.role)) {
      return NextResponse.json({ error: "Action réservée aux administrateurs" }, { status: 403 });
    }
    const agencyId = await getAgencyId();
    const pending = await db.passwordReset.findMany({
      where: { agencyId, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      include: { user: { select: { name: true, email: true, role: true } } },
    });
    return NextResponse.json({
      requests: pending.map((r) => ({
        id: r.id, token: r.token, userName: r.user.name, userEmail: r.user.email,
        userRole: r.user.role, createdAt: r.createdAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

/** Révoque une demande en attente (ADMIN/SUPERADMIN). */
export async function DELETE(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isAdmin(user.role)) {
      return NextResponse.json({ error: "Action réservée aux administrateurs" }, { status: 403 });
    }
    const agencyId = await getAgencyId();
    const id = req.nextUrl.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id requis" }, { status: 400 });
    const reset = await db.passwordReset.findFirst({ where: { id, agencyId } });
    if (!reset) return NextResponse.json({ error: "Demande introuvable" }, { status: 404 });
    await db.passwordReset.delete({ where: { id: reset.id } });
    await writeAudit(db, {
      action: "DELETE",
      entity: "PasswordReset",
      entityId: reset.id,
      label: "Demande de réinitialisation révoquée",
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
