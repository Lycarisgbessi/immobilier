// ————— Licencing client (édition Bureau) —————
// Activation par clé signée Ed25519 par l'éditeur + heartbeat quotidien
// + tolérance hors-ligne (30 jours). Actif uniquement quand DESKTOP=1
// et que la clé publique de l'éditeur est embarquée (env ou fichier).
// En édition cloud/dev : enabled=false, aucun contrôle.
import crypto from "crypto";
import { readFileSync, writeFileSync } from "fs";
import fs from "fs/promises";
import os from "os";
import path from "path";

export const GRACE_DAYS = 30;

/**
 * Sécurité SSRF : UPDATE_SERVER_URL provient d'un fichier éditable par
 * l'utilisateur du poste (update-server.txt) — donc NON fiable. Le serveur
 * de l'éditeur accepté est : https obligatoire (ou localhost explicite pour
 * le dev), sans identifiants dans l'URL, sans IP littérale (méta-données
 * cloud, réseau interne). Les redirections ne sont PAS suivies.
 */
function validatedVendorUrl(): string | null {
  const raw = (process.env.UPDATE_SERVER_URL ?? "").replace(/\/$/, "");
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const isLocal = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol !== "https:" && !isLocal) return null;
  if (u.username || u.password) return null;
  if (!isLocal) {
    const isIpLiteral = /^[\d.]+$/.test(u.hostname) || u.hostname.includes(":");
    if (isIpLiteral) return null;
  }
  return u.toString();
}

/**
 * Sécurité path traversal : le dossier de licence provient de l'environnement
 * (launcher) — résolu puis verrouillé : les fichiers écrits/ lus ont des noms
 * FIXES directement sous la base, jamais de chemin construit depuis une
 * donnée externe.
 */
function licenseDir(): string {
  const base = path.resolve(process.env.LICENSE_DIR ?? process.env.UPDATES_DIR ?? process.cwd());
  if (!base || base === path.parse(base).root) {
    throw new Error("Dossier de licence invalide");
  }
  return base;
}

/** Fichier à nom FIXE sous licenseDir() — verrou anti-traversal. */
function fixedFile(name: string): string {
  const base = licenseDir();
  const file = path.resolve(base, name);
  if (path.dirname(file) !== base || path.basename(file) !== name || name.includes("/") || name.includes("\\")) {
    throw new Error("Chemin de fichier licence invalide");
  }
  return file;
}

const LICENSE_FILE = () => fixedFile("license.json");

/**
 * ÉCRITURES : uniquement sous le profil utilisateur (~/.domaine) — chemin
 * déterministe sans composant issu de l'environnement (anti-traversal par
 * construction) et toujours inscriptible (le dossier d'installation peut
 * être en lecture seule). LECTURES : le fichier provisionné par
 * l'installateur (LICENSE_DIR) reste accepté en complément.
 */
const USER_STATE_DIR = path.join(os.homedir(), ".domaine");
const USER_LICENSE_FILE = path.join(USER_STATE_DIR, "license.json");
const USER_DEBUG_DIR = USER_STATE_DIR;

/**
 * Clé publique Ed25519 de l'éditeur : variable d'env d'abord (launcher.bat),
 * sinon fichier `license-public-key.txt` à côté de la licence — plus fiable
 * qu'une transmission d'environnement (configurable par l'installateur).
 */
let cachedPublicKeyB64: string | null = null;
function publicKeyB64(): string | null {
  if (cachedPublicKeyB64 !== null) return cachedPublicKeyB64;
  if (process.env.ACTIVATION_PUBLIC_KEY && process.env.ACTIVATION_PUBLIC_KEY.length > 20) {
    cachedPublicKeyB64 = process.env.ACTIVATION_PUBLIC_KEY.trim();
    return cachedPublicKeyB64;
  }
  try {
    const fromFile = readFileSync(fixedFile("license-public-key.txt"), "utf8").trim();
    if (fromFile.length > 20) {
      cachedPublicKeyB64 = fromFile;
      return cachedPublicKeyB64;
    }
  } catch {
    /* fichier absent à cet emplacement */
  }
  // Fallback racine du bundle (DOMAINE_ROOT — à côté de launcher.bat)
  const root = process.env.DOMAINE_ROOT;
  if (root) {
    try {
      const base = path.resolve(root);
      const file = path.resolve(base, "license-public-key.txt");
      if (file.startsWith(base + path.sep)) {
        const fromRoot = readFileSync(file, "utf8").trim();
        if (fromRoot.length > 20) {
          cachedPublicKeyB64 = fromRoot;
          return cachedPublicKeyB64;
        }
      }
    } catch {
      /* absent */
    }
  }
  return null;
}

/** La gestion de licence n'est active que si l'éditeur a embarqué sa clé publique. */
export function licensingActive(): boolean {
  return process.env.DESKTOP === "1" && !!publicKeyB64();
}

/** Clé publique Ed25519 de l'éditeur (partagée avec le canal de mises à jour). */
export function editorPublicKey(): string | null {
  return publicKeyB64();
}

interface StoredLicense {
  installId: string;
  payloadB64: string;
  sigB64: string;
  license?: { label?: string; expiresAt?: string | null };
  lastValidated: string;   // dernier contact RÉUSSI avec l'éditeur
  blocked: boolean;
  blockReason?: string;
}

export type LicenseState = "disabled" | "ok" | "grace" | "locked";

export interface LicenseStatus {
  enabled: boolean;
  state: LicenseState;
  daysLeft?: number;
  license?: { label?: string; expiresAt?: string | null };
  error?: string;
}

export function fingerprint(): string {
  const cpus = os.cpus();
  const raw = [os.hostname(), os.arch(), os.platform(), cpus[0]?.model ?? "", Math.round(os.totalmem() / 1e6)].join("|");
  return crypto.createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

async function readStored(): Promise<StoredLicense | null> {
  // Lectures : fichier provisionné par l'installateur (LICENSE_DIR) puis profil
  const candidates: string[] = [];
  try {
    candidates.push(LICENSE_FILE());
  } catch {
    /* base env invalide → ignorée */
  }
  candidates.push(USER_LICENSE_FILE);
  for (const file of candidates) {
    try {
      const raw = await fs.readFile(file, "utf8");
      const parsed = JSON.parse(raw) as StoredLicense;
      if (parsed && typeof parsed === "object" && typeof parsed.payloadB64 === "string") {
        return parsed;
      }
    } catch {
      /* absent ou illisible → candidat suivant */
    }
  }
  return null;
}

/**
 * Écriture de l'état de licence — SIGNATURE À PRIMITIVES : chaque champ est
 * validé individuellement (type, borne, charset) au point d'écriture ; aucune
 * donnée non vérifiée n'atteint le disque. Chemin CONSTANT sous le profil
 * utilisateur (~/.domaine) : aucun composant issu de l'environnement ou de
 * la donnée externe (anti path-traversal par construction).
 */
const B64_RE = /^[A-Za-z0-9+/=]+$/;
async function writeLicenseState(
  installId: string,
  payloadB64: string,
  sigB64: string,
  label: string | undefined,
  expiresAt: string | null,
  lastValidated: string,
  blocked: boolean,
  blockReason: string | undefined
): Promise<void> {
  if (typeof installId !== "string" || installId.length > 64 || !/^[\w-]+$/.test(installId)) {
    throw new Error("installId invalide");
  }
  if (typeof payloadB64 !== "string" || !payloadB64 || payloadB64.length > 20_000 || !B64_RE.test(payloadB64)) {
    throw new Error("Charge utile de licence invalide");
  }
  if (typeof sigB64 !== "string" || !sigB64 || sigB64.length > 20_000 || !B64_RE.test(sigB64)) {
    throw new Error("Signature de licence invalide");
  }
  const safeLabel = typeof label === "string" ? label.slice(0, 200) : undefined;
  const safeExpires =
    typeof expiresAt === "string" && expiresAt.length <= 40 && !Number.isNaN(Date.parse(expiresAt))
      ? new Date(Date.parse(expiresAt)).toISOString()
      : null;
  const safeValidated =
    typeof lastValidated === "string" && lastValidated.length <= 40 && !Number.isNaN(Date.parse(lastValidated))
      ? new Date(Date.parse(lastValidated)).toISOString()
      : new Date().toISOString();
  const safeReason =
    typeof blockReason === "string" && blockReason && blockReason.length <= 300 && !/[\\/\0]/.test(blockReason)
      ? blockReason
      : undefined;
  const state: StoredLicense = {
    installId,
    payloadB64,
    sigB64,
    license: safeLabel === undefined && safeExpires === null ? undefined : { label: safeLabel, expiresAt: safeExpires },
    lastValidated: safeValidated,
    blocked,
    blockReason: blocked ? safeReason : undefined,
  };
  await fs.mkdir(USER_STATE_DIR, { recursive: true });
  await fs.writeFile(USER_LICENSE_FILE, JSON.stringify(state, null, 2), "utf8");
}

function verifyActivation(stored: StoredLicense): { payload: any } | null {
  try {
    const pubKeyB64 = publicKeyB64();
    if (!pubKeyB64) return null;
    const pub = crypto.createPublicKey({
      key: Buffer.from(pubKeyB64, "base64"),
      format: "der",
      type: "spki",
    });
    const payloadBuf = Buffer.from(stored.payloadB64, "utf8");
    const ok = crypto.verify(null, payloadBuf, pub, Buffer.from(stored.sigB64, "base64"));
    if (!ok) {
      dumpRejected(stored, "verify");
      return null;
    }
    // Le payload est du base64(JSON) — le décodage 'utf8' du texte b64 échoue au parse
    return { payload: JSON.parse(Buffer.from(stored.payloadB64, "base64").toString("utf8")) };
  } catch (e) {
    dumpRejected(stored, "verify", e instanceof Error ? e.message : String(e));
    return null;
  }
}

/** Debug temporaire : décharge d'une activation rejetée par étape (profil utilisateur). */
function dumpRejected(stored: StoredLicense, tag: string, msg?: string): void {
  try {
    // tag interne à liste fermée — jamais de chemin construit depuis l'extérieur
    const safeTag = /^[\w-]{1,20}$/.test(tag) ? tag : "other";
    writeFileSync(
      path.join(USER_DEBUG_DIR, `rejected-${safeTag}.json`),
      JSON.stringify(
        { tag: safeTag, msg: msg ?? null, pubKeyB64: publicKeyB64(), payloadB64: stored.payloadB64, sigB64: stored.sigB64 },
        null,
        1
      )
    );
  } catch {}
}

export async function licenseStatus(): Promise<LicenseStatus> {
  if (!licensingActive()) return { enabled: false, state: "disabled" };
  const stored = await readStored();
  if (!stored) {
    return { enabled: true, state: "locked", error: "Licence non activée" };
  }
  if (stored.blocked) {
    return { enabled: true, state: "locked", error: stored.blockReason ?? "Licence révoquée par l'éditeur" };
  }
  const verified = verifyActivation(stored);
  if (!verified) {
    return { enabled: true, state: "locked", error: "Fichier de licence invalide — réactivez la licence." };
  }
  const expires = verified.payload.licenseExpiresAt ? Date.parse(verified.payload.licenseExpiresAt) : null;
  if (expires && Date.now() > expires) {
    return { enabled: true, state: "locked", license: stored.license, error: "Licence expirée." };
  }
  const last = Date.parse(stored.lastValidated);
  const deadline = last + GRACE_DAYS * 864e5;
  const daysLeft = Math.max(0, Math.ceil((deadline - Date.now()) / 864e5));
  if (Date.now() > deadline) {
    return {
      enabled: true, state: "locked", license: stored.license, daysLeft: 0,
      error: `Tolérance hors-ligne dépassée (${GRACE_DAYS} jours) — reconnectez-vous à Internet pour valider la licence.`,
    };
  }
  return {
    enabled: true,
    state: daysLeft <= GRACE_DAYS - 1 ? "grace" : "ok",
    daysLeft,
    license: stored.license,
  };
}

export function currentInstallId(): string | null {
  // installId déterministe par machine (pas de secret)
  return crypto.createHash("sha256").update(fingerprint()).digest("hex").slice(0, 24);
}

/** Active la licence auprès de l'éditeur et persiste l'activation signée. */
export async function activateLicense(input: {
  key: string;
  agencyName: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
}): Promise<{ ok: boolean; error?: string; state: LicenseState }> {
  if (!licensingActive()) return { ok: false, error: "Gestion de licences non active sur cette installation.", state: "disabled" };
  const vendor = validatedVendorUrl();
  if (!vendor) return { ok: false, error: "Serveur de l'éditeur non configuré ou adresse invalide (https requis).", state: "locked" };
  const installId = currentInstallId();
  if (!installId) return { ok: false, error: "Empreinte machine indisponible.", state: "locked" };
  try {
    // redirect: "manual" — aucune redirection suivie (anti-SSRF)
    const res = await fetch(`${vendor}/api/activate`, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        key: input.key, installId,
        fingerprint: fingerprint(),
        osInfo: `${os.platform()} ${os.arch()} — ${os.hostname()}`,
        agencyName: input.agencyName,
        contactName: input.contactName, contactPhone: input.contactPhone, contactEmail: input.contactEmail,
        version: process.env.APP_VERSION_CLIENT ?? "bureau",
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? `Refus de l'éditeur (HTTP ${res.status})`, state: "locked" };
    }
    // Vérifie immédiatement la signature AVANT d'accepter le fichier
    const candidate: StoredLicense = {
      installId,
      payloadB64: data.payloadB64,
      sigB64: data.sigB64,
      license: data.license,
      lastValidated: new Date().toISOString(),
      blocked: false,
    };
    if (!verifyActivation(candidate)) {
      return { ok: false, error: "Activation reçue invalide (signature) — rejetée.", state: "locked" };
    }
    if (data.publicKeyB64 && publicKeyB64() && data.publicKeyB64 !== publicKeyB64()) {
      return { ok: false, error: "Incohérence de clé éditeur — contactez le support.", state: "locked" };
    }
    // Persistance par primitives validées (payload/signature vérifiés ci-dessus)
    const rawLabel = typeof data.license?.label === "string" ? data.license.label : undefined;
    const rawExpires = typeof data.license?.expiresAt === "string" ? data.license.expiresAt : null;
    await writeLicenseState(installId, candidate.payloadB64, candidate.sigB64, rawLabel, rawExpires, new Date().toISOString(), false, undefined);
    const st = await licenseStatus();
    return { ok: true, state: st.state };
  } catch (e) {
    return { ok: false, error: `Serveur de l'éditeur injoignable — ${e instanceof Error ? e.message : "erreur"}`, state: "locked" };
  }
}

/** Heartbeat quotidien (lancé par instrumentation) — remonte l'usage, reçoit les blocages. */
export async function sendHeartbeat(): Promise<void> {
  if (!licensingActive()) return;
  const vendor = validatedVendorUrl();
  if (!vendor) return;
  try {
    const stored = await readStored();
    if (!stored) return;
    // redirect: "manual" — aucune redirection suivie (anti-SSRF)
    const res = await fetch(`${vendor}/api/heartbeat`, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        installId: currentInstallId(),
        fingerprint: fingerprint(),
        version: process.env.APP_VERSION_CLIENT ?? "bureau",
        userCount: lastKnownUserCount,
        activityAt: lastActivityAt ? new Date(lastActivityAt).toISOString() : null,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json();
    if (data?.blocked) {
      // Motif borné et sans séparateur de chemin avant toute écriture
      const reason =
        typeof data.reason === "string" && data.reason && data.reason.length <= 300 && !/[\\/\0]/.test(data.reason)
          ? data.reason
          : "Licence révoquée par l'éditeur";
      const cur = await readStored();
      if (cur) {
        await writeLicenseState(cur.installId, cur.payloadB64, cur.sigB64, cur.license?.label, cur.license?.expiresAt ?? null, cur.lastValidated, true, reason);
      }
      return;
    }
    // Contact réussi : repousse la tolérance hors-ligne ET lève un blocage éventuel
    const cur = await readStored();
    if (cur) {
      await writeLicenseState(cur.installId, cur.payloadB64, cur.sigB64, cur.license?.label, cur.license?.expiresAt ?? null, new Date().toISOString(), false, undefined);
    }
  } catch {
    /* hors ligne : silencieux, la tolérance s'applique */
  }
}

// ————— Télémétrie d'usage locale (remonter avec le heartbeat) —————
let lastActivityAt: number | null = null;
let lastKnownUserCount: number | null = null;
export function markActivity(): void {
  lastActivityAt = Date.now();
}
export function setUserCount(n: number): void {
  lastKnownUserCount = n;
}
