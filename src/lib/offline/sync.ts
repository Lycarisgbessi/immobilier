// ————— Moteur de synchronisation bidirectionnelle (client) —————
// Push : envoie le changeLog local non synchronisé au serveur.
// Pull : télécharge les changements serveur depuis le dernier curseur.
// Conflits : LWW (l'horodatage d'origine le plus récent gagne), côté client
// comme côté serveur. Tombstones circulent dans les deux sens (30 j).
//
// Convention de nommage : le protocole (serveur) parle en noms SINGULIERS
// Prisma (« property », « due », « tx »…) ; la base locale Dexie en PLURIELS
// (« properties », « dues », « txs »…). Les deux sens sont traduits ici,
// en un seul endroit, pour éviter toute dérive.
"use client";
import { CHANGELOG_TABLES, db, tables, getMeta, setMeta, purgeOldTombstones } from "./db";

export interface SyncResult {
  pushed: number;
  pulled: number;
  served: boolean;   // le serveur a-t-il répondu ?
  error?: string;
}

const JWT_KEY = "domaine-jwt";

/** Protocole (singulier Prisma) → table Dexie (pluriel). */
export const TABLE_BY_MODEL: Record<string, string> = {
  owner: "owners", property: "properties", tenant: "tenants", lease: "leases",
  due: "dues", payment: "payments", invoice: "invoices", sale: "sales",
  charge: "charges", cost: "costs", doc: "docs", tx: "txs",
  account: "accounts", tax: "taxes", fxRate: "fxRates", incident: "incidents",
  saleInstallment: "saleInstallments",
};
/** Table Dexie (pluriel) → protocole (singulier Prisma). */
const MODEL_BY_TABLE: Record<string, string> = Object.fromEntries(
  Object.entries(TABLE_BY_MODEL).map(([m, t]) => [t, m])
);

export function getJwt(): string | null {
  try { return localStorage.getItem(JWT_KEY); } catch { return null; }
}
export function setJwt(token: string | null): void {
  try {
    if (token) localStorage.setItem(JWT_KEY, token);
    else localStorage.removeItem(JWT_KEY);
  } catch { /* storage indisponible */ }
}

function authHeaders(): Record<string, string> {
  const t = getJwt();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

/** PUSH : envoie les écritures locales non synchronisées. */
async function push(): Promise<number> {
  const pending = await tables.changeLog.where("synced").equals(0).toArray();
  if (pending.length === 0) return 0;

  const res = await fetch("/api/sync/push", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({
      changes: pending.map((c) => ({
        table: MODEL_BY_TABLE[c.table] ?? c.table, // pluriel local → singulier protocole
        entityId: c.entityId, op: c.op,
        data: c.data, at: c.at,
      })),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error ?? `push HTTP ${res.status}`);
  }
  // marquer comme synchronisés
  await Promise.all(pending.map((c) => (c.id !== undefined ? tables.changeLog.update(c.id, { synced: 1 }) : Promise.resolve())));
  return pending.length;
}

/** Applique un changement serveur dans la base locale (traduction de table incluse). */
async function applyServerChange(
  c: { table: string; entityId: string; op: string; data: Record<string, unknown> | null; at: string }
): Promise<boolean> {
  if (c.table === "agency") {
    // Ligne agence : profil + compteurs de numérotation (pour l'offline)
    await setMeta("agencyRow", c.data);
    return true;
  }
  const tbl = tables[TABLE_BY_MODEL[c.table] ?? c.table];
  if (!tbl) return false;
  if (c.op === "delete") {
    const row = (await tbl.get(c.entityId)) as Record<string, unknown> | undefined;
    if (row) {
      row.deletedAt = c.at; row.updatedAt = c.at;
      await tbl.put(row);
    }
  } else {
    const row = { ...c.data, id: c.entityId, updatedAt: c.at, deletedAt: null };
    await tbl.put(row);
  }
  return true;
}

/** PULL : applique les changements serveur depuis le dernier curseur. */
async function pull(): Promise<number> {
  const cursor = (await getMeta("lastPullCursor") as string) ?? "";
  const params = new URLSearchParams();
  if (cursor) params.set("since", cursor);
  const res = await fetch(`/api/sync/pull?${params}`, {
    headers: authHeaders(),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error ?? `pull HTTP ${res.status}`);
  }
  const j = await res.json() as {
    cursor: string;
    changes: Array<{ table: string; entityId: string; op: string; data: Record<string, unknown> | null; at: string }>;
  };
  if (!j.changes?.length) return 0;

  let n = 0;
  for (const c of j.changes) {
    if (await applyServerChange(c)) n++;
  }
  await setMeta("lastPullCursor", j.cursor);
  return n;
}

/** Synchronisation complète : push puis pull puis purge tombstones. */
export async function syncNow(): Promise<SyncResult> {
  try {
    await purgeOldTombstones();
    const pushed = await push();
    const pulled = await pull();
    await setMeta("lastSyncAt", new Date().toISOString());
    return { pushed, pulled, served: true };
  } catch (e) {
    return { pushed: 0, pulled: 0, served: false, error: e instanceof Error ? e.message : "erreur de sync" };
  }
}

/** Premier login d'un poste : télécharge TOUTE la base du client depuis le serveur. */
export async function fullPull(): Promise<number> {
  const res = await fetch("/api/sync/pull?full=1", { headers: authHeaders(), signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`pull complet HTTP ${res.status}`);
  const j = await res.json() as { cursor: string; changes: Array<{ table: string; entityId: string; op: string; data: Record<string, unknown> | null; at: string }> };
  let n = 0;
  for (const c of j.changes) {
    if (!c.data && c.op !== "delete") continue;
    if (await applyServerChange(c)) n++;
  }
  await setMeta("lastPullCursor", j.cursor);
  // Le miroir est prêt : les lectures hors ligne sont désormais servies localement.
  await setMeta("mirrorReady", true);
  return n;
}

// ───── Déclenchement différé (après chaque écriture locale) ─────
let syncTimer: ReturnType<typeof setTimeout> | null = null;
/** Programme une sync 2 s après la dernière écriture locale (anti-rafale). */
export function scheduleSync(): void {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void syncNow();
  }, 2_000);
}

/** Planificateur : sync périodique (5 min) + au retour du réseau. Idempotent. */
let schedulerStarted = false;
export function startSyncScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;
  setInterval(() => void syncNow(), 5 * 60_000);
  window.addEventListener("online", () => void syncNow());
}

/**
 * Initialise le miroir local après une connexion réussie :
 *   1. JWT (30 j) pour la sync — même identifiants que la session cookie ;
 *   2. session utilisateur + cache utilisateurs (admin) en méta locale,
 *      pour servir /api/auth/session et /api/settings hors ligne ;
 *   3. miroir : téléchargement COMPLET au premier login, incrémental ensuite ;
 *   4. planificateur (périodique + retour du réseau).
 * Non bloquant : toute erreur est consignée, la session cookie reste utilisable.
 */
export async function initSessionMirror(email: string, password: string): Promise<void> {
  try {
    // 1. JWT (meilleur effort — hors ligne, un JWT existant reste valable)
    try {
      const res = await fetch("/api/auth/jwt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const j = await res.json() as { token?: string };
        if (j.token) setJwt(j.token);
      }
    } catch { /* hors ligne : JWT conservé */ }

    // 2. Session locale pour les lectures offline
    try {
      const sess = await fetch("/api/auth/session", { signal: AbortSignal.timeout(15_000) })
        .then((r) => (r.ok ? r.json() : null));
      if (sess?.user) {
        await setMeta("sessionUser", sess.user);
        if (sess.user.isAdmin) {
          const st = await fetch("/api/settings", { signal: AbortSignal.timeout(15_000) })
            .then((r) => (r.ok ? r.json() : null));
          if (st) await setMeta("usersCache", st.users ?? []);
        }
      }
    } catch { /* hors ligne : session déjà en méta */ }

    // 3. Miroir — complet au premier login, incrémental ensuite
    const ready = (await getMeta("mirrorReady")) === true;
    if (ready) {
      const r = await syncNow();
      if (r.error) console.warn("[offline] sync incrémentale :", r.error);
    } else {
      const n = await fullPull();
      console.log(`[offline] miroir initial téléchargé (${n} lignes)`);
    }

    // 4. Planificateur
    startSyncScheduler();
  } catch (e) {
    console.warn("[offline] initSessionMirror", e);
  }
}

export { CHANGELOG_TABLES };
