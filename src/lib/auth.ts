import { scryptSync, randomBytes, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { db } from "@/lib/db";

export type SessionUser = {
  id: string;
  agencyId: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  ownerId: string | null;
};

export const ADMIN_ROLES = ["SUPERADMIN", "ADMIN"];
export const STAFF_ROLES = ["SUPERADMIN", "ADMIN", "MANAGER", "ACCOUNTANT"];

export const SESSION_COOKIE = "ob_uid";

/** Cookie de session : `id.version` — la version révoque les cookies antérieurs. */
export function sessionCookieValue(userId: string, sessionVersion: number): string {
  return `${userId}.${sessionVersion}`;
}

function parseSessionCookie(value: string | undefined): { userId: string; version: number } | null {
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  if (dot === -1) {
    // Cookie hérité (avant l'introduction des versions) → version 0
    return { userId: value, version: 0 };
  }
  const userId = value.slice(0, dot);
  const version = Number(value.slice(dot + 1));
  if (!userId || !Number.isInteger(version) || version < 0) return null;
  return { userId, version };
}

/**
 * Options du cookie de session.
 * `secure` : activé en production (HTTPS). Valve d'échappement pour un
 * déploiement servi en HTTP simple — COOKIE_SECURE=false — à n'utiliser
 * que derrière un réseau de confiance : sinon le navigateur rejette le
 * cookie et la connexion devient impossible.
 */
export function sessionCookieOptions(maxAgeSeconds: number) {
  const secure =
    process.env.COOKIE_SECURE === "true" ||
    (process.env.COOKIE_SECURE !== "false" && process.env.NODE_ENV === "production");
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
    secure,
  };
}

/** Un ADMIN/SUPERADMIN gère l'agence (utilisateurs, paramètres, sauvegarde). */
export function isAdmin(role: string): boolean {
  return ADMIN_ROLES.includes(role);
}

/** Tout le personnel opérationnel ; le rôle OWNER (propriétaire) est en lecture seule sur son périmètre. */
export function isStaff(role: string): boolean {
  return STAFF_ROLES.includes(role);
}

/** Hash scrypt au format "salt:hash" (hex). */
export function hashPassword(plain: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(plain, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

/**
 * Vérifie un mot de passe contre la valeur stockée.
 * - "ok"     : hash scrypt valide
 * - "legacy" : ancien mot de passe stocké en clair et valide (à migrer)
 * - "fail"   : incorrect
 */
export function verifyPassword(plain: string, stored: string): "ok" | "legacy" | "fail" {
  if (!stored) return "fail";
  if (stored.includes(":")) {
    const [salt, hash] = stored.split(":");
    try {
      const candidate = scryptSync(plain, salt, 64);
      const expected = Buffer.from(hash, "hex");
      return candidate.length === expected.length && timingSafeEqual(candidate, expected)
        ? "ok"
        : "fail";
    } catch {
      return "fail";
    }
  }
  return plain === stored ? "legacy" : "fail";
}

/**
 * Vérification factice (temps constant-ish) : exécutée quand l'email n'existe
 * pas afin que le temps de réponse d'un échec de login ne permette pas de
 * distinguer « email inconnu » de « mot de passe erroné ».
 */
let dummyHash: string | null = null;
export function equalizeLoginTiming(plain: string): void {
  if (!dummyHash) dummyHash = hashPassword(`timing-${randomBytes(8).toString("hex")}`);
  verifyPassword(plain, dummyHash);
}

/** Incrémente la version de session : TOUS les cookies émis avant deviennent invalides. */
export async function bumpSessionVersion(userId: string): Promise<void> {
  await db.user.update({
    where: { id: userId },
    data: { sessionVersion: { increment: 1 } },
  });
}

/** Utilisateur courant depuis le cookie de session (actif, version à jour). */
export async function getSessionUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const parsed = parseSessionCookie(store.get(SESSION_COOKIE)?.value);
  if (!parsed) return null;
  const user = await db.user.findUnique({ where: { id: parsed.userId } });
  if (!user || !user.active) return null;
  // Révocation : un cookie antérieur à un changement de mot de passe est refusé.
  if (user.sessionVersion !== parsed.version) return null;
  return {
    id: user.id,
    agencyId: user.agencyId,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active,
    ownerId: user.ownerId ?? null,
  };
}
