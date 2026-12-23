// ————— Base locale IndexedDB (offline-first) —————
// Miroir des tables métier du serveur + journal des changements + tombstones.
// Toute écriture métier : réducteur pur → écriture locale confirmée → changeLog.
// La synchronisation (sync.ts) pousse le changeLog et tire les changements serveur.
import Dexie, { type Table } from "dexie";

export interface ChangeLogEntry {
  id?: number;                 // auto-incrément local
  table: string;               // table métier (ex. "properties")
  entityId: string;            // id de l'entité
  op: "create" | "update" | "delete";
  data: unknown;               // données complètes de la ligne (état après opération)
  at: string;                  // horodatage du poste (ISO)
  synced: 0 | 1;               // 0 = à pousser, 1 = poussé
}

export interface MetaEntry {
  key: string;                 // "lastPullCursor" | "lastPushAt" | "installId" | "sessionVersion"
  value: unknown;
}

// Journal des dictées vocales — STRICTEMENT LOCAL : volontairement hors
// CHANGELOG_TABLES, jamais synchronisée vers le serveur.
export interface VoiceJournalEntry {
  id?: number;                 // auto-incrément local
  at: string;                  // ISO
  transcript: string;          // transcription complète
  kind: string;                // kind principal de la dictée (ou "mixed")
  validated: number;           // fiches insérées
  total: number;               // fiches détectées
  results: string[];           // libellés des insertions (n° de quittance…)
}

// Colonnes communes à toutes les lignes synchronisées :
//   agencyId (tenant), updatedAt (LWW), deletedAt (tombstone, null si vivant)
const NAMES = [
  "owners", "properties", "tenants", "leases", "dues", "payments",
  "invoices", "sales", "charges", "costs", "docs", "txs",
  "accounts", "taxes", "fxRates", "incidents", "saleInstallments",
] as const;

export const CHANGELOG_TABLES = NAMES;

const db = new Dexie("orbis-offline");

// schéma : table → "id, agencyId, updatedAt, deletedAt"
const schemaShape: Record<string, string> = {};
for (const n of NAMES) schemaShape[n] = "id, agencyId, updatedAt, deletedAt";
schemaShape.changeLog = "++id, table, entityId, synced, at";
schemaShape.meta = "key";
schemaShape.voiceJournal = "++id, at";
// v1 : 16 tables métier ; v2 : + échéanciers de vente (saleInstallments) ;
// v3 : + journal vocal local (voiceJournal, jamais synchronisé).
// Une base existante monte automatiquement à la dernière version à l'ouverture.
const v1Shape = { ...schemaShape };
delete v1Shape.saleInstallments;
delete v1Shape.voiceJournal;
const v2Shape = { ...schemaShape };
delete v2Shape.voiceJournal;
db.version(1).stores(v1Shape);
db.version(2).stores(v2Shape);
db.version(3).stores(schemaShape);

export const tables = {
  changeLog: db.table("changeLog") as Table<ChangeLogEntry, number>,
  meta: db.table("meta") as Table<MetaEntry, string>,
  voiceJournal: db.table("voiceJournal") as Table<VoiceJournalEntry, number>,
} as Record<string, Table<unknown, string>> & {
  changeLog: Table<ChangeLogEntry, number>;
  meta: Table<MetaEntry, string>;
  voiceJournal: Table<VoiceJournalEntry, number>;
};
for (const n of NAMES) tables[n] = db.table(n) as Table<unknown, string>;

export { db };

// ───── helpers méta ─────
export async function getMeta(key: string): Promise<unknown> {
  const e = await tables.meta.get(key);
  return e?.value;
}
export async function setMeta(key: string, value: unknown): Promise<void> {
  await tables.meta.put({ key, value });
}

// ───── réducteur pur + écriture locale confirmée + journalisation ─────
// Le verrou multi-onglets (write-lock) est pris par l'appelant (write-locked.ts).
export type Op = "create" | "update" | "delete";

/**
 * Écrit une entité dans la base locale :
 *   1. réducteur pur appliqué (l'appelant fournit l'état final complet) ;
 *   2. persistance IndexedDB confirmée (await) ;
 *   3. journalisation dans changeLog (sync différée).
 * Une suppression = tombstone (deletedAt = maintenant, la ligne reste 30 j).
 */
export async function applyLocalWrite(
  table: string,
  entityId: string,
  op: Op,
  data: Record<string, unknown> | null,
  agencyId: string,
): Promise<void> {
  const now = new Date().toISOString();
  const tbl = tables[table];
  if (!tbl) throw new Error(`Table inconnue: ${table}`);

  if (op === "delete") {
    // tombstone : marquer supprimé, purger après 30 j par la sync serveur
    const row = (await tbl.get(entityId)) as Record<string, unknown> | undefined;
    if (row) {
      row.deletedAt = now;
      row.updatedAt = now;
      await tbl.put(row);
    } else {
      // ligne jamais vue localement : tombstone minimale
      await tbl.put({ id: entityId, agencyId, deletedAt: now, updatedAt: now });
    }
  } else {
    const row = { ...(data ?? {}), id: entityId, agencyId, updatedAt: now, deletedAt: null };
    await tbl.put(row);
  }

  await tables.changeLog.add({
    table, entityId, op,
    data: op === "delete" ? null : { ...(data ?? {}), id: entityId, agencyId, updatedAt: now },
    at: now,
    synced: 0,
  });
}

/** Purge les tombstones de plus de 30 jours (appelé par la sync). */
export async function purgeOldTombstones(): Promise<void> {
  const cutoff = new Date(Date.now() - 30 * 864e5).toISOString();
  for (const n of NAMES) {
    await tables[n]
      .where("deletedAt")
      .below(cutoff)
      .delete();
  }
}
