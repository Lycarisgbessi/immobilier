// Sous-système de mise à jour — Édition Bureau.
//
// Principe :
//   1. Le serveur de l'éditeur expose un manifest : {version, url, sha256, notes}
//   2. L'application compare, télécharge le bundle, vérifie son SHA-256,
//      et le place dans le dossier « updates » HORS de l'arborescence remplacée
//   3. « Redémarrer et appliquer » : l'app marque l'update comme prêt puis
//      s'arrête — le lanceur Windows (launcher.bat → prestart.cjs) relance,
//      constate le bundle en attente, remplace les fichiers, rejoue le schéma
//      (prisma db push) et redémarre l'application.
// Les données (SQLite) vivent dans %APPDATA%/Domaine — jamais remplacées.
import * as crypto from "crypto";
import { createWriteStream } from "fs";
import fs from "fs/promises";
import path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { APP_VERSION } from "@/lib/app-version";
import { editorPublicKey } from "@/lib/licensing";

export const UPDATE_SERVER_URL = process.env.UPDATE_SERVER_URL ?? "";
export const UPDATES_DIR = process.env.UPDATES_DIR ?? path.join(process.cwd(), "updates");

export interface UpdateManifest {
  version: string;
  url: string;
  sha256: string;
  notes?: string;
  date?: string;
}

export interface PendingUpdate extends UpdateManifest {
  downloadedAt: string;
  restartRequested?: boolean;
}

/** Comparaison de versions « 2026.1.0 » style, croissante. */
export function isNewerVersion(candidate: string, current: string): boolean {
  return cmpVersions(candidate, current) > 0;
}

function cmpVersions(a: string, b: string): number {
  const pa = String(a||"").split(".").map((x)=>parseInt(x,10)||0);
  const pb = String(b||"").split(".").map((x)=>parseInt(x,10)||0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i]||0)-(pb[i]||0);
    if (d !== 0) return d;
  }
  return 0;
}

async function ensureUpdatesDir(): Promise<string> {
  await fs.mkdir(UPDATES_DIR, { recursive: true });
  return UPDATES_DIR;
}

/** Dernier état connu de vérification (persisté pour affichage offline). */
export async function readLastCheck(): Promise<{
  checkedAt: string;
  latest?: string;
  updateAvailable: boolean;
  notes?: string;
  error?: string;
} | null> {
  try {
    return JSON.parse(await fs.readFile(path.join(await ensureUpdatesDir(), "last-check.json"), "utf8"));
  } catch {
    return null;
  }
}

/**
 * Récupère le manifest ET sa signature Ed25519, vérifie la signature avec la
 * clé publique de l'éditeur AVANT d'accorder la moindre confiance au contenu.
 * Un manifest falsifié (version/piège) est rejeté. Requis en édition Bureau.
 */
async function fetchSignedManifest(): Promise<{ manifest: UpdateManifest; raw: string }> {
  const base = UPDATE_SERVER_URL.replace(/\/$/, "");
  const res = await fetch(`${base}/manifest.json`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`manifest HTTP ${res.status}`);
  const raw = await res.text();
  const pubKey = editorPublicKey();
  if (!pubKey) {
    // Édition cloud/dev sans licensing : pas de vérification possible
    return { manifest: JSON.parse(raw) as UpdateManifest, raw };
  }
  const sigRes = await fetch(`${base}/manifest.sig`, { signal: AbortSignal.timeout(10_000) });
  if (!sigRes.ok) throw new Error("manifest non signé — mise à jour refusée par sécurité");
  const sigB64 = (await sigRes.text()).trim();
  const pub = crypto.createPublicKey({
    key: Buffer.from(pubKey, "base64"),
    format: "der",
    type: "spki",
  });
  const ok = crypto.verify(null, Buffer.from(raw, "utf8"), pub, Buffer.from(sigB64, "base64"));
  if (!ok) throw new Error("Signature du manifest invalide — mise à jour refusée (contenu non authentique).");
  return { manifest: JSON.parse(raw) as UpdateManifest, raw };
}

/** Interroge le serveur de l'éditeur. Échoue doucement si hors ligne. */
export async function checkForUpdate(): Promise<{
  checkedAt: string;
  current: string;
  latest?: string;
  updateAvailable: boolean;
  notes?: string;
  error?: string;
}> {
  const checkedAt = new Date().toISOString();
  let result: Awaited<ReturnType<typeof checkForUpdate>>;
  if (!UPDATE_SERVER_URL) {
    result = {
      checkedAt, current: APP_VERSION, updateAvailable: false,
      error: "Aucun serveur de mises à jour configuré (UPDATE_SERVER_URL).",
    };
  } else {
    try {
      const { manifest } = await fetchSignedManifest();
      const available = isNewerVersion(manifest.version, APP_VERSION);
      result = {
        checkedAt,
        current: APP_VERSION,
        latest: manifest.version,
        updateAvailable: available,
        notes: manifest.notes,
      };
    } catch (e) {
      result = {
        checkedAt,
        current: APP_VERSION,
        updateAvailable: false,
        error: `Serveur de mises à jour injoignable (hors ligne ?) — ${e instanceof Error ? e.message : "erreur"}`,
      };
    }
  }
  await ensureUpdatesDir();
  await fs.writeFile(path.join(UPDATES_DIR, "last-check.json"), JSON.stringify(result, null, 2), "utf8");
  return result;
}

/** Télécharge le bundle, vérifie son SHA-256, le met en attente. */
export async function downloadUpdate(): Promise<{ ok: boolean; version?: string; error?: string }> {
  if (!UPDATE_SERVER_URL) return { ok: false, error: "Aucun serveur de mises à jour configuré." };
  const dir = await ensureUpdatesDir();
  try {
    // Manifest SIGNÉ récupéré juste avant le bundle (anti-TOCTOU)
    const { manifest } = await fetchSignedManifest();
    if (!isNewerVersion(manifest.version, APP_VERSION)) {
      return { ok: false, error: "Aucune mise à jour plus récente que la version installée." };
    }
    const bundle = await fetch(manifest.url, { signal: AbortSignal.timeout(10 * 60_000) });
    if (!bundle.ok || !bundle.body) throw new Error(`bundle HTTP ${bundle.status}`);

    const zipPath = path.join(dir, "pending.zip");
    const hash = crypto.createHash("sha256");
    const nodeStream = Readable.fromWeb(bundle.body as Parameters<typeof Readable.fromWeb>[0]);
    await pipeline(nodeStream, async function* (source) {
      for await (const chunk of source) {
        hash.update(chunk);
        yield chunk;
      }
    }, createWriteStream(zipPath));

    const actual = hash.digest("hex");
    if (manifest.sha256 && actual.toLowerCase() !== manifest.sha256.toLowerCase()) {
      await fs.rm(zipPath, { force: true });
      return { ok: false, error: "Somme de contrôle invalide — téléchargement rejeté." };
    }

    const pending: PendingUpdate = {
      ...manifest,
      sha256: actual,
      downloadedAt: new Date().toISOString(),
      restartRequested: true,
    };
    await fs.writeFile(path.join(dir, "pending.json"), JSON.stringify(pending, null, 2), "utf8");
    return { ok: true, version: manifest.version };
  } catch (e) {
    return { ok: false, error: `Téléchargement impossible — ${e instanceof Error ? e.message : "erreur"}` };
  }
}

/** Bundles archivés (versions précédentes) — candidats au ROLLBACK. */
export interface RollbackEntry {
  version: string;
  sha256: string;
  file: string;
  archivedAt?: string;
}

export async function listRollbacks(): Promise<RollbackEntry[]> {
  const archiveDir = path.join(await ensureUpdatesDir(), "archive");
  const out: RollbackEntry[] = [];
  try {
    for (const f of await fs.readdir(archiveDir)) {
      if (!f.endsWith(".meta.json")) continue;
      try {
        const meta = JSON.parse(await fs.readFile(path.join(archiveDir, f), "utf8"));
        const zip = f.replace(/\.meta\.json$/, ".zip");
        if (await fs.stat(path.join(archiveDir, zip)).then(() => true).catch(() => false)) {
          out.push({ version: meta.version, sha256: meta.sha256, file: zip, archivedAt: meta.archivedAt });
        }
      } catch {}
    }
  } catch {}
  return out.sort((a, b) => cmpVersions(b.version, a.version));
}

/** Prépare un ROLLBACK vers une version archivée (puis « Redémarrer et appliquer »). */
export async function prepareRollback(version: string): Promise<{ ok: boolean; error?: string }> {
  const archiveDir = path.join(await ensureUpdatesDir(), "archive");
  const metaPath = path.join(archiveDir, `domaine-${version}.meta.json`);
  const zipSource = path.join(archiveDir, `domaine-${version}.zip`);
  try {
    const meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
    if (!(await fs.stat(zipSource).then(() => true).catch(() => false))) {
      return { ok: false, error: "Bundle archivé introuvable." };
    }
    const dir = await ensureUpdatesDir();
    await fs.copyFile(zipSource, path.join(dir, "pending.zip"));
    const pending: PendingUpdate = {
      version: meta.version,
      sha256: meta.sha256,
      url: `archive/${meta.version}`,
      downloadedAt: new Date().toISOString(),
      restartRequested: true,
    };
    await fs.writeFile(path.join(dir, "pending.json"), JSON.stringify(pending, null, 2), "utf8");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Rollback impossible — ${e instanceof Error ? e.message : "erreur"}` };
  }
}

/** Bundle en attente d'application (consulté par l'UI et le lanceur). */
export async function readPendingUpdate(): Promise<PendingUpdate | null> {
  try {
    return JSON.parse(await fs.readFile(path.join(await ensureUpdatesDir(), "pending.json"), "utf8"));
  } catch {
    return null;
  }
}
