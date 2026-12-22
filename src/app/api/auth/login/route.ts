import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import {
  SESSION_COOKIE,
  equalizeLoginTiming,
  hashPassword,
  sessionCookieOptions,
  sessionCookieValue,
  verifyPassword,
} from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";

/**
 * Connexion — mot de passe vérifié via scrypt (lib/auth).
 * - Migration transparente : mot de passe "legacy" (en clair) re-hashé.
 * - Cookie de session `id.version` : secure en HTTPS, révocable en masse
 *   via User.sessionVersion (incrémentée à chaque changement de mot de passe).
 * - Échec → 401 générique ; vérification factice quand l'email est inconnu
 *   afin que le temps de réponse ne permette pas d'énumérer les comptes.
 */
export async function POST(req: NextRequest) {
  try {
    const { email, password } = await req.json();
    await getAgencyId(); // amorçage du jeu de démo si base vide (désactivable)
    const normalizedEmail = String(email ?? "").toLowerCase().trim();
    const plain = String(password ?? "");
    const user = await db.user.findUnique({ where: { email: normalizedEmail } });
    if (!user) {
      equalizeLoginTiming(plain);
      return NextResponse.json({ error: "Identifiants invalides" }, { status: 401 });
    }
    const check = verifyPassword(plain, user.password);
    if (check === "fail") {
      return NextResponse.json({ error: "Identifiants invalides" }, { status: 401 });
    }
    if (!user.active) {
      return NextResponse.json({ error: "Compte désactivé" }, { status: 403 });
    }
    if (check === "legacy") {
      // Ancien mot de passe en clair valide → hashage et persistance (migration transparente)
      await db.user.update({
        where: { id: user.id },
        data: { password: hashPassword(plain) },
      });
    }
    // Télémétrie SaaS : dernière connexion de l'agence
    await db.agency
      .update({ where: { id: user.agencyId }, data: { lastLoginAt: new Date() } })
      .catch(() => {});
    const res = NextResponse.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    });
    res.cookies.set(
      SESSION_COOKIE,
      sessionCookieValue(user.id, user.sessionVersion),
      sessionCookieOptions(60 * 60 * 24 * 30)
    );
    await writeAudit(db, {
      action: "LOGIN", entity: "User", entityId: user.id, label: user.email,
    });
    return res;
  } catch (e) {
    // Licence verrouillée (édition Bureau) → 423 explicite
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message, code: "LICENSE" }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de connexion" }, { status: 500 });
  }
}
