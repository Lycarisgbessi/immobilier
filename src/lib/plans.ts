// Plans d'abonnement hébergés — limites serveur (source unique)
export const PLANS: Record<string, { label: string; maxProperties: number; maxUsers: number }> = {
  FREE: { label: "Essai / Gratuit", maxProperties: 10, maxUsers: 3 },
  PRO: { label: "Pro", maxProperties: 250, maxUsers: 15 },
};
export const TRIAL_DAYS = 14;
