import { db } from "@/lib/db";
import { ensureSeed } from "@/lib/seed";
import { getSessionUser, type SessionUser } from "@/lib/auth";

/** Erreur levée quand une écriture tombe dans une période verrouillée. */
export class PeriodLockedError extends Error {
  code = "PERIOD_LOCKED";
  constructor(public lockedUntil: Date) {
    super(
      `Période verrouillée jusqu'au ${lockedUntil.toLocaleDateString("fr-FR")} — écriture rétroactive interdite.`
    );
  }
}

/**
 * Résout l'agence courante : celle de l'utilisateur connecté en priorité,
 * repli sur la première agence (contexte seed / endpoints publics).
 */
export async function getAgencyId(): Promise<string> {
  const user = await getSessionUser();
  if (user) return user.agencyId;
  await ensureSeed();
  const agency = await db.agency.findFirst();
  if (!agency) throw new Error("Aucune agence");
  return agency.id;
}

export async function getAgency() {
  const user = await getSessionUser();
  if (user) {
    const agency = await db.agency.findUnique({ where: { id: user.agencyId } });
    if (agency) return agency;
  }
  await ensureSeed();
  const agency = await db.agency.findFirst();
  if (!agency) throw new Error("Aucune agence");
  return agency;
}

/** Utilisateur courant depuis le cookie de session. */
export async function getCurrentUser(): Promise<SessionUser | null> {
  return getSessionUser();
}

/**
 * Périmètre de lecture de la requête : agencyId + cloisonnement éventuel
 * par propriétaire (rôle OWNER relié à une entité Owner).
 */
export async function getScope(): Promise<{ agencyId: string; ownerId: string | null }> {
  const user = await getSessionUser();
  if (!user) {
    await ensureSeed();
    const agency = await db.agency.findFirst();
    if (!agency) throw new Error("Aucune agence");
    return { agencyId: agency.id, ownerId: null };
  }
  return { agencyId: user.agencyId, ownerId: user.role === "OWNER" ? user.ownerId : null };
}

/**
 * Verrouillage de période : rejette toute écriture financière datée
 * avant la période verrouillée (Agency.lockedUntil).
 * @throws PeriodLockedError → la route doit répondre 409.
 */
export async function assertUnlocked(date: Date | string): Promise<{ lockedUntil: Date | null }> {
  const agencyId = await getAgencyId();
  const agency = await db.agency.findUnique({ where: { id: agencyId } });
  const lockedUntil = agency?.lockedUntil ?? null;
  if (lockedUntil && new Date(date) < lockedUntil) {
    throw new PeriodLockedError(lockedUntil);
  }
  return { lockedUntil };
}
