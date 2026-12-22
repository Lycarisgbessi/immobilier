// Validation centralisée côté serveur — enums métier, dataUrls, dates, limites.
import { BusinessError } from "@/lib/errors";
import {
  PROPERTY_TYPES, PROPERTY_STATUS, PROPERTY_PURPOSE, ACQUISITION_MODES,
  COST_CATEGORIES, CHARGE_CATEGORIES, CHARGE_FREQUENCIES, DOC_CATEGORIES,
  PAYMENT_METHODS, LEASE_STATUS, RENEWAL_MODES, INVOICE_TYPES, INVOICE_STATUS,
  SALE_STATUS, SALE_PAYMENT_MODES, ACCOUNT_TYPES, OWNER_TYPES, TENANT_TYPES,
} from "@/lib/constants";

// ————— Enums —————

/** Valide une valeur d'énumération ; renvoie la valeur ou lève une 400 FR. */
export function requireEnum(
  map: Record<string, string>,
  value: unknown,
  field: string
): string {
  const v = String(value ?? "");
  if (!map[v]) {
    throw new BusinessError(`Valeur invalide pour « ${field} »`);
  }
  return v;
}

/** Comme requireEnum mais tolère l'absence (undefined / null / ""). */
export function optionalEnum(
  map: Record<string, string>,
  value: unknown,
  field: string
): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return requireEnum(map, value, field);
}

export const PROPERTY_TYPE_VALUES = Object.keys(PROPERTY_TYPES);
export const PROPERTY_STATUS_VALUES = Object.keys(PROPERTY_STATUS);
export const PROPERTY_PURPOSE_VALUES = Object.keys(PROPERTY_PURPOSE);
export const ACQUISITION_MODE_VALUES = Object.keys(ACQUISITION_MODES);
export const COST_CATEGORY_VALUES = Object.keys(COST_CATEGORIES);
export const CHARGE_CATEGORY_VALUES = Object.keys(CHARGE_CATEGORIES);
export const CHARGE_FREQUENCY_VALUES = Object.keys(CHARGE_FREQUENCIES);
export const DOC_CATEGORY_VALUES = Object.keys(DOC_CATEGORIES);
export const PAYMENT_METHOD_VALUES = Object.keys(PAYMENT_METHODS);
export const LEASE_STATUS_VALUES = Object.keys(LEASE_STATUS);
export const RENEWAL_VALUES = Object.keys(RENEWAL_MODES);
export const INVOICE_TYPE_VALUES = Object.keys(INVOICE_TYPES);
export const INVOICE_STATUS_VALUES = Object.keys(INVOICE_STATUS);
export const SALE_STATUS_VALUES = Object.keys(SALE_STATUS);
export const SALE_PAYMENT_MODE_VALUES = Object.keys(SALE_PAYMENT_MODES);
export const ACCOUNT_TYPE_VALUES = Object.keys(ACCOUNT_TYPES);
export const OWNER_TYPE_VALUES = Object.keys(OWNER_TYPES);
export const TENANT_TYPE_VALUES = Object.keys(TENANT_TYPES);

// ————— dataUrls (documents / photos) —————

/**
 * Seuls les formats réellement affichables/imprimables sont acceptés.
 * Interdits volontairement : text/html, image/svg+xml, tout type exécutable
 * (un document déposé ne doit jamais pouvoir exécuter du script dans l'app).
 */
const SAFE_DATAURL_RE =
  /^data:(image\/(?:png|jpe?g|webp|gif)|application\/pdf);base64,[A-Za-z0-9+/=\r\n]+$/;

export function isSafeDocumentDataUrl(v: unknown): v is string {
  return typeof v === "string" && SAFE_DATAURL_RE.test(v) && v.length <= 4_200_000;
}

/** Mime dérivé du dataUrl (source de vérité) — jamais du champ client. */
export function mimeFromDataUrl(dataUrl: string): string | null {
  const m = dataUrl.match(/^data:([^;]+);base64,/);
  return m ? m[1] : null;
}

/** Photo principale d'un bien : chemin local (/photos/…) ou dataUrl image. */
export function isSafePhotoRef(v: unknown): v is string {
  if (typeof v !== "string" || !v) return false;
  if (v.startsWith("/") && !v.startsWith("//")) return true;
  return (
    SAFE_DATAURL_RE.test(v) &&
    v.startsWith("data:image/") &&
    v.length <= 4_200_000
  );
}

// ————— Corps de requête —————

/**
 * Lit un corps JSON avec limite de taille : évite qu'un upload géant ne soit
 * parsé en mémoire avant tout contrôle (docs/photos surtout).
 */
export async function readJson<T = Record<string, unknown>>(
  req: Request,
  maxChars = 2_000_000
): Promise<T> {
  const text = await req.text();
  if (text.length > maxChars) {
    throw new BusinessError("Requête trop volumineuse", 413);
  }
  try {
    return (text ? JSON.parse(text) : {}) as T;
  } catch {
    throw new BusinessError("Corps de requête JSON invalide", 400);
  }
}

// ————— Chaînes bornées —————

/** Trim + coupe à max caractères ; null si vide (champ optionnel). */
export function bounded(v: unknown, max: number): string | null {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

/** Trim + coupe ; lève 400 si vide (champ requis). */
export function boundedRequired(v: unknown, field: string, max = 200): string {
  const s = bounded(v, max);
  if (!s) throw new BusinessError(`${field} requis`);
  return s;
}

// ————— Dates —————

/**
 * Parse tolérant : une date seule « yyyy-mm-dd » est interprétée en heure
 * LOCALE (new Date() la lirait en UTC → décalage d'un jour côté serveur).
 * ISO complet : parsé nativement.
 */
export function parseFlexibleDate(v: unknown): Date | null {
  if (v === undefined || v === null || v === "") return null;
  if (v instanceof Date) return v;
  const s = String(v);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

export function requireDate(v: unknown, field = "Date"): Date {
  const d = parseFlexibleDate(v);
  if (!d) throw new BusinessError(`${field} invalide`);
  return d;
}

/** Nombre positif strict requis (montants). */
export function requirePositiveAmount(v: unknown, field = "Montant"): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) {
    throw new BusinessError(`${field} invalide`);
  }
  return n;
}
