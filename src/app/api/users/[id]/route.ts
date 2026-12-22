import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { ADMIN_ROLES, getSessionUser, hashPassword, isAdmin } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

type Params = { params: Promise<{ id: string }> };

const ROLES = ["SUPERADMIN", "ADMIN", "OWNER", "MANAGER", "ACCOUNTANT"];

function safeUser(u: {
  id: string; name: string; email: string; role: string; active: boolean;
  ownerId: string | null; createdAt: Date;
}) {
  return {
    id: u.id, name: u.name, email: u.email, role: u.role,
    active: u.active, ownerId: u.ownerId, createdAt: u.createdAt,
  };
}

/** Modification d'un utilisateur — réservée aux administrateurs. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser) {
      return NextResponse.json({ error: "Session requise" }, { status: 401 });
    }
    if (!isAdmin(sessionUser.role)) {
      return NextResponse.json({ error: "Accès refusé — droits administrateur requis" }, { status: 403 });
    }
    const { id } = await params;
    const target = await db.user.findFirst({ where: { id, agencyId: sessionUser.agencyId } });
    if (!target) {
      return NextResponse.json({ error: "Utilisateur introuvable" }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    const data: Prisma.UserUncheckedUpdateInput = {};

    if (body.name !== undefined) {
      const name = String(body.name).trim();
      if (!name) {
        return NextResponse.json({ error: "Le nom ne peut pas être vide" }, { status: 400 });
      }
      data.name = name;
    }
    if (body.role !== undefined) {
      const role = String(body.role);
      if (!ROLES.includes(role)) {
        return NextResponse.json({ error: "Rôle invalide" }, { status: 400 });
      }
      data.role = role;
    }
    if (body.active !== undefined) {
      if (typeof body.active !== "boolean") {
        return NextResponse.json({ error: "« active » doit être un booléen" }, { status: 400 });
      }
      data.active = body.active;
    }
    if (body.ownerId !== undefined) {
      if (body.ownerId === null || body.ownerId === "") {
        data.ownerId = null;
      } else {
        const owner = await db.owner.findFirst({
          where: { id: String(body.ownerId), agencyId: sessionUser.agencyId },
        });
        if (!owner) {
          return NextResponse.json(
            { error: "Propriétaire introuvable dans cette agence" },
            { status: 400 }
          );
        }
        data.ownerId = owner.id;
      }
    }
    if (body.password !== undefined && body.password !== null && String(body.password) !== "") {
      const password = String(body.password);
      if (password.length < 6) {
        return NextResponse.json(
          { error: "Le mot de passe doit contenir au moins 6 caractères" },
          { status: 400 }
        );
      }
      data.password = hashPassword(password);
      // Révocation immédiate des sessions existantes du compte ciblé
      data.sessionVersion = { increment: 1 };
    }

    // Interdiction de se désactiver soi-même
    if (id === sessionUser.id && data.active === false) {
      return NextResponse.json(
        { error: "Vous ne pouvez pas désactiver votre propre compte" },
        { status: 409 }
      );
    }

    // Interdiction de retirer le dernier administrateur actif de l'agence
    const newRole = typeof data.role === "string" ? data.role : target.role;
    const newActive = typeof data.active === "boolean" ? data.active : target.active;
    if (isAdmin(target.role) && (!isAdmin(newRole) || !newActive)) {
      const otherAdmins = await db.user.count({
        where: {
          agencyId: sessionUser.agencyId,
          id: { not: target.id },
          role: { in: ADMIN_ROLES },
          active: true,
        },
      });
      if (otherAdmins === 0) {
        return NextResponse.json(
          { error: "Impossible de retirer le dernier administrateur actif de l'agence" },
          { status: 409 }
        );
      }
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: "Aucune modification fournie" }, { status: 400 });
    }

    const updated = await db.user.update({ where: { id }, data });
    await writeAudit(db, {
      action: "UPDATE", entity: "User", entityId: updated.id, label: updated.email,
      details: { fields: Object.keys(data).filter((f) => f !== "password") },
    });
    return NextResponse.json({ user: safeUser(updated) });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur" }, { status: 500 });
  }
}

/** Suppression définitive d'un utilisateur — réservée aux administrateurs. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser) {
      return NextResponse.json({ error: "Session requise" }, { status: 401 });
    }
    if (!isAdmin(sessionUser.role)) {
      return NextResponse.json({ error: "Accès refusé — droits administrateur requis" }, { status: 403 });
    }
    const { id } = await params;
    const target = await db.user.findFirst({ where: { id, agencyId: sessionUser.agencyId } });
    if (!target) {
      return NextResponse.json({ error: "Utilisateur introuvable" }, { status: 404 });
    }

    // Interdiction de supprimer son propre compte
    if (id === sessionUser.id) {
      return NextResponse.json(
        { error: "Vous ne pouvez pas supprimer votre propre compte" },
        { status: 409 }
      );
    }
    // Interdiction de supprimer le dernier administrateur actif de l'agence
    if (isAdmin(target.role) && target.active) {
      const otherAdmins = await db.user.count({
        where: {
          agencyId: sessionUser.agencyId,
          id: { not: target.id },
          role: { in: ADMIN_ROLES },
          active: true,
        },
      });
      if (otherAdmins === 0) {
        return NextResponse.json(
          { error: "Impossible de supprimer le dernier administrateur actif de l'agence" },
          { status: 409 }
        );
      }
    }

    // Hard delete — un utilisateur relié à une entité Owner est simplement délié :
    // l'entité Owner, ses biens et ses documents ne sont pas touchés.
    // Les demandes de réinitialisation en attente sont purgées avec le compte.
    await db.passwordReset.deleteMany({ where: { userId: id } });
    await db.user.delete({ where: { id } });
    await writeAudit(db, {
      action: "DELETE", entity: "User", entityId: id, label: target.email,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur" }, { status: 500 });
  }
}
