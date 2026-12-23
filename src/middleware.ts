import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

/**
 * Barrière de session : toute route API exige un cookie de session VALIDE,
 * sauf endpoints publics. Vérification complète ICI (runtime nodejs) :
 * - cookie absent → 401 ;
 * - cookie présent mais session morte (compte désactivé/supprimé,
 *   sessionVersion dépassée après reset mot de passe) → 401 — un cookie
 *   périmé ne doit JAMAIS être traité comme anonyme.
 * La vérification fine des rôles/périmètres reste dans les routes
 * (lib/auth.ts, lib/agency.ts).
 */
const PUBLIC_API = [
  "/api/auth/login",
  "/api/auth/jwt",
  "/api/bootstrap",
  "/api/auth/forgot",
  "/api/auth/reset",
  // Licence (édition Bureau) : l'écran d'activation doit être accessible
  // AVANT toute session — c'est lui qui débloque le reste de l'application.
  "/api/app/license",
  // Inscription d'agence (SaaS hébergé) — publique, avant toute session.
  "/api/saas/signup",
  // Sync offline-first : ces routes vérifient leur PROPRE JWT Bearer
  // (le middleware à cookie ne s'applique pas — le client peut être hors ligne).
  "/api/sync/pull",
  "/api/sync/push",
];

export const config = {
  runtime: "nodejs",
  matcher: ["/api/:path*"],
};

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (!pathname.startsWith("/api/")) return NextResponse.next();
  if (PUBLIC_API.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return NextResponse.next();
  }
  const raw = req.cookies.get("ob_uid")?.value;
  if (!raw) {
    return NextResponse.json({ error: "Session requise" }, { status: 401 });
  }
  // Cookie « id.version » (ou id hérité → version 0)
  const dot = raw.lastIndexOf(".");
  const userId = dot === -1 ? raw : raw.slice(0, dot);
  const version = dot === -1 ? 0 : Number(raw.slice(dot + 1));
  if (!userId || !Number.isInteger(version) || version < 0) {
    return NextResponse.json({ error: "Session invalide" }, { status: 401 });
  }
  try {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { active: true, sessionVersion: true, role: true, agencyId: true },
    });
    if (!user || !user.active || user.sessionVersion !== version) {
      return NextResponse.json({ error: "Session invalide ou expirée — reconnectez-vous." }, { status: 401 });
    }
    // ───── Garde SaaS : agence suspendue ou essai expiré → 423 uniforme ─────
    if (user.role !== "SUPERADMIN" && user.agencyId) {
      const agency = await db.agency.findUnique({
        where: { id: user.agencyId },
        select: { status: true, trialEndsAt: true },
      });
      if (agency) {
        if (agency.status === "SUSPENDED") {
          return NextResponse.json(
            { error: "Ce compte est suspendu — contactez votre éditeur pour le réactiver.", code: "SUSPENDED" },
            { status: 423 }
          );
        }
        if (
          agency.status === "TRIAL" &&
          agency.trialEndsAt &&
          agency.trialEndsAt.getTime() < Date.now()
        ) {
          return NextResponse.json(
            {
              error: "Votre période d'essai est terminée — souscrivez un plan pour continuer.",
              code: "TRIAL_EXPIRED",
            },
            { status: 423 }
          );
        }
      }
    }
    return NextResponse.next();
  } catch (e) {
    console.error("[middleware]", e);
    return NextResponse.json({ error: "Erreur de session" }, { status: 500 });
  }
}
