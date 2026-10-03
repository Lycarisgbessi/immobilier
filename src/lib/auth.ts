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

/** Utilisateur courant depuis le cookie de session (actif uniquement). */
export async function getSessionUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const uid = store.get("dm_uid")?.value;
  if (!uid) return null;
  const user = await db.user.findUnique({ where: { id: uid } });
  if (!user || !user.active) return null;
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
