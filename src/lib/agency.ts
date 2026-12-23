import { db } from "@/lib/db";
import { ensureSeed } from "@/lib/seed";
import { getSessionUser, SESSION_COOKIE, type SessionUser } from "@/lib/auth";
import { cookies } from "next/headers";
import { BusinessError } from "@/lib/errors";
import { licensingActive, licenseStatus, markActivity } from "@/lib/licensing";

/**
 * Garde anti-fuite : un cookie PRÉSENT mais invalide (révoqué par un
 * changement de mot de passe, compte supprimé…) ne doit JAMAIS être traité
 * comme un accès anonyme — les routes de lecture reposant sur getScope
 * renvoyaient sinon les données complètes de l'agence. → 401.
 */
async function rejectStaleSession(): Promise<void> {
  const store = await cookies();
  if (store.get(SESSION_COOKIE)?.value) {
    const user = await getSessionUser();
    if (!user) {
      throw new BusinessError("Session invalide ou expirée — reconnectez-vous.", 401);
    }
  }
}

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
 * Garde-fou anti-piraterie (édition Bureau) : bloque TOUTE l'application
 * (lecture comme écriture) tant que la licence n'est pas valide — activation
 * initiale, révocation éditeur ou tolérance hors-ligne dépassée (30 j).
 * Inerte en édition cloud/développement.
 */
async function assertUsableLicense(): Promise<void> {
  if (!licensingActive()) return;
  const st = await licenseStatus();
  if (st.state === "locked") {
    throw new BusinessError(
      `Licence requise — ${st.error ?? "activez votre licence pour utiliser l'application."}`,
      423
    );
  }
  markActivity();
}

/**
 * Garde SaaS : une agence SUSPENDED (ou TRIAL expirée) ne peut pas utiliser
 * l'application — sauf un SUPERADMIN de la plateforme (le mien, pas un client).
 * Les agences TRIAL expirées sont traitées comme suspendues jusqu'à souscription.
 */
async function assertAgencyUsable(agencyId: string, role?: string): Promise<void> {
  const agency = await db.agency.findUnique({
    where: { id: agencyId },
    select: { status: true, trialEndsAt: true, name: true },
  });
  if (!agency) return;
  if (agency.status === "SUSPENDED") {
    if (role === "SUPERADMIN") return;
    throw new BusinessError(
      "Ce compte est suspendu — contactez votre éditeur pour le réactiver.",
      423
    );
  }
  if (
    agency.status === "TRIAL" &&
    agency.trialEndsAt &&
    agency.trialEndsAt.getTime() < Date.now() &&
    role !== "SUPERADMIN"
  ) {
    throw new BusinessError(
      "Votre période d'essai est terminée — souscrivez un plan pour continuer à utiliser la plateforme.",
      423
    );
  }
}

/**
 * Résout l'agence courante : celle de l'utilisateur connecté en priorité,
 * repli sur la première agence (contexte seed / endpoints publics).
 */
export async function getAgencyId(): Promise<string> {
  await assertUsableLicense();
  const user = await getSessionUser();
  if (user) {
    await assertAgencyUsable(user.agencyId, user.role);
    return user.agencyId;
  }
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
  await rejectStaleSession();
  await assertUsableLicense();
  const user = await getSessionUser();
  if (!user) {
    await ensureSeed();
    const agency = await db.agency.findFirst();
    if (!agency) throw new Error("Aucune agence");
    return { agencyId: agency.id, ownerId: null };
  }
  await assertAgencyUsable(user.agencyId, user.role);
  markActivity();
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
