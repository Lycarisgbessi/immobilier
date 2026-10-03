// Formatage — GNF sans décimales, séparateur = espace insécable, dates jj/mm/aaaa

export const NBSP = "\u00A0";

const nbsp = (s: string) => s.replace(/[\u202F\u00A0\u2009\u2007]/g, NBSP);

export function fmtMoney(value: number | null | undefined, currency = "GNF"): string {
  if (value == null || !isFinite(value)) return `—${NBSP}${currency}`;
  const decimals = currency === "GNF" ? 0 : 2;
  const sign = value < 0 ? "−" : "";
  const s = new Intl.NumberFormat("fr-FR", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Math.abs(value));
  return `${sign}${nbsp(s)}${NBSP}${currency}`;
}

/** Vue synthèse : 1,2 Md GNF / 125 M GNF / 45 k GNF (valeur exacte au survol via title) */
export function fmtMoneyShort(value: number | null | undefined, currency = "GNF"): string {
  if (value == null || !isFinite(value)) return `—${NBSP}${currency}`;
  const sign = value < 0 ? "−" : "";
  const abs = Math.abs(value);
  const dec = (v: number, d: number) =>
    v.toFixed(d).replace(".", ",").replace(/,0+$/, "");
  if (abs >= 1e9) return `${sign}${dec(abs / 1e9, abs >= 1e10 ? 0 : 1)}${NBSP}Md${NBSP}${currency}`;
  if (abs >= 1e6) return `${sign}${dec(abs / 1e6, abs >= 1e7 ? 0 : 1)}${NBSP}M${NBSP}${currency}`;
  if (abs >= 1e4) return `${sign}${dec(abs / 1e3, 0)}${NBSP}k${NBSP}${currency}`;
  return fmtMoney(value, currency);
}

export function fmtNum(value: number | null | undefined, decimals = 0): string {
  if (value == null || !isFinite(value)) return "—";
  return nbsp(
    new Intl.NumberFormat("fr-FR", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(value)
  );
}

export function fmtPct(value: number | null | undefined, decimals = 1): string {
  if (value == null || !isFinite(value)) return "—";
  return `${nbsp((value * 100).toFixed(decimals).replace(".", ","))}${NBSP}%`;
}

export function toDate(v: string | number | Date | null | undefined): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

/** 12/03/2026 */
export function fmtDate(v: string | number | Date | null | undefined): string {
  const d = toDate(v);
  if (!d) return "—";
  return nbsp(
    new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }).format(d)
  );
}

/** 12 mars 2026 */
export function fmtDateLong(v: string | number | Date | null | undefined): string {
  const d = toDate(v);
  if (!d) return "—";
  return nbsp(
    new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" }).format(d)
  );
}

/** mars 2026 */
export function fmtMonth(v: string | number | Date | null | undefined): string {
  const d = toDate(v);
  if (!d) return "—";
  return nbsp(
    new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(d)
  );
}

/** 12 mars 2026 */
export function fmtDateTime(v: string | number | Date | null | undefined): string {
  const d = toDate(v);
  if (!d) return "—";
  return `${fmtDate(d)}${NBSP}·${NBSP}${d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
}

/** Écart en mois (approximatif) */
export function monthsBetween(a: Date, b: Date): number {
  return Math.max(0, (b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24 * 30.44));
}

export function daysBetween(a: Date, b: Date): number {
  return Math.max(0, Math.floor((b.getTime() - a.getTime()) / 86400000));
}

/** Input date yyyy-mm-dd → Date locale (évite les décalages UTC) */
export function parseInputDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  const [y, m, d] = s.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

/** yyyy-mm-dd pour <input type="date"> */
export function toInputDate(v: string | Date | null | undefined): string {
  const d = toDate(v);
  if (!d) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
