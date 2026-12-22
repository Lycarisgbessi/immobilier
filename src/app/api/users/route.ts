import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUser, hashPassword, isAdmin } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

const ROLES = ["SUPERADMIN", "ADMIN", "OWNER", "MANAGER", "ACCOUNTANT"];

/** Liste des utilisateurs de l'agence — réservée aux administrateurs. */
export async function GET() {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser) {
      return NextResponse.json({ error: "Session requise" }, { status: 401 });
    }
    if (!isAdmin(sessionUser.role)) {
      return NextResponse.json({ error: "Accès refusé — droits administrateur requis" }, { status: 403 });
    }
    const users = await db.user.findMany({
      where: { agencyId: sessionUser.agencyId },
      orderBy: [{ active: "desc" }, { name: "asc" }],
      select: {
        id: true, name: true, email: true, role: true, active: true,
        ownerId: true, createdAt: true,
        owner: { select: { name: true } },
      },
    });
    return NextResponse.json({
      users: users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        active: u.active,
        ownerId: u.ownerId,
        ownerName: u.owner?.name ?? null,
        createdAt: u.createdAt,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur" }, { status: 500 });
  }
}

/** Création d'un utilisateur de l'agence — réservée aux administrateurs. */
export async function POST(req: NextRequest) {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser) {
      return NextResponse.json({ error: "Session requise" }, { status: 401 });
    }
    if (!isAdmin(sessionUser.role)) {
      return NextResponse.json({ error: "Accès refusé — droits administrateur requis" }, { status: 403 });
    }
    const body = await req.json().catch(() => ({}));
    const name = String(body.name ?? "").trim();
    const email = String(body.email ?? "").toLowerCase().trim();
    const role = String(body.role ?? "").trim();
    const password = String(body.password ?? "");

    if (!name) {
      return NextResponse.json({ error: "Le nom est requis" }, { status: 400 });
    }
    if (!email || !email.includes("@")) {
      return NextResponse.json({ error: "Email invalide" }, { status: 400 });
    }
    if (!ROLES.includes(role)) {
      return NextResponse.json({ error: "Rôle invalide" }, { status: 400 });
    }
    if (password.length < 6) {
      return NextResponse.json(
        { error: "Le mot de passe doit contenir au moins 6 caractères" },
        { status: 400 }
      );
    }
    const existing = await db.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json({ error: "Cet email est déjà utilisé" }, { status: 409 });
    }

    // ───── Quota plan SaaS (utilisateurs de l'agence) ─────
    const agency = await db.agency.findUnique({
      where: { id: sessionUser.agencyId },
      select: { maxUsers: true },
    });
    if (agency) {
      const count = await db.user.count({ where: { agencyId: sessionUser.agencyId } });
      if (count >= agency.maxUsers) {
        return NextResponse.json(
          {
            error: `Quota atteint : votre plan autorise ${agency.maxUsers} utilisateurs (${count} présents). Passez au plan supérieur.`,
            code: "QUOTA",
          },
          { status: 403 }
        );
      }
    }

    // Cloisonnement propriétaire : l'entité Owner doit appartenir à l'agence
    let ownerId: string | null = null;
    if (body.ownerId) {
      const owner = await db.owner.findFirst({
        where: { id: String(body.ownerId), agencyId: sessionUser.agencyId },
      });
      if (!owner) {
        return NextResponse.json(
          { error: "Propriétaire introuvable dans cette agence" },
          { status: 400 }
        );
      }
      ownerId = owner.id;
    }

    const user = await db.user.create({
      data: {
        agencyId: sessionUser.agencyId,
        name,
        email,
        role,
        active: true,
        password: hashPassword(password),
        ownerId,
      },
    });
    await writeAudit(db, {
      action: "CREATE", entity: "User", entityId: user.id, label: user.email,
      details: { role: user.role, ownerId: user.ownerId },
    });
    return NextResponse.json(
      {
        user: {
          id: user.id, name: user.name, email: user.email, role: user.role,
          active: user.active, ownerId: user.ownerId, createdAt: user.createdAt,
        },
      },
      { status: 201 }
    );
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur" }, { status: 500 });
  }
}
