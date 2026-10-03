import { db } from "@/lib/db";
import { ensureSeed } from "@/lib/seed";

/** Résout l'agence courante (crée le jeu de démo si la base est vide). */
export async function getAgencyId(): Promise<string> {
  await ensureSeed();
  const agency = await db.agency.findFirst();
  if (!agency) throw new Error("Aucune agence");
  return agency.id;
}

export async function getAgency() {
  await ensureSeed();
  const agency = await db.agency.findFirst();
  if (!agency) throw new Error("Aucune agence");
  return agency;
}

/** Utilisateur courant depuis le cookie de session (démo). */
export async function getCurrentUser() {
  const { cookies } = await import("next/headers");
  const store = await cookies();
  const uid = store.get("dm_uid")?.value;
  if (!uid) return null;
  const user = await db.user.findUnique({ where: { id: uid } });
  return user;
}
