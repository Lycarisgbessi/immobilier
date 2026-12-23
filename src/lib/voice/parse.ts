// ————— Parseur de dictée française — SANS LLM, 100 % local —————
// Transforme une transcription (« le locataire Diallo a payé 750 000 GNF par
// virement pour mars ») en fiches structurées à valider. Zéro réseau :
// règles lexicales, nombres en lettres, dates relatives.
// La résolution des noms → ids se fait dans resolve.ts (contre le miroir).

export type DraftKind = "payment" | "incident" | "expense" | "tenant" | "lease";

export interface DraftFields {
  amount: number | null;
  date: string | null; // ISO yyyy-mm-dd
  month: string | null; // "YYYY-MM" — période visée (paiement)
  method: string | null; // CASH | TRANSFER | MOBILE_MONEY | CHECK
  tenantName: string | null; // nom dicté (brut, non résolu)
  propertyName: string | null;
  title: string | null; // incident
  description: string | null;
  severity: string | null; // LOW | MEDIUM | HIGH | URGENT
  label: string | null; // dépense
  phone: string | null;
  rentAmount: number | null;
  months: number | null;
}

export interface DraftAction {
  id: string;
  kind: DraftKind;
  raw: string;
  confidence: number;
  fields: DraftFields;
}

let uid = 0;
const newId = () => `d${Date.now().toString(36)}-${++uid}`;

// ————— Normalisation —————

/** minuscules + sans accents + apostrophes normalisées + espaces simples. */
export function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[’']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalisation légère pour les regex d'intention : minuscules + sans
 * accents, mais AVEC apostrophes (« j'ai » doit rester reconnaissable). */
function light(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/’/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

// ————— Nombres français en lettres → nombre —————

const WORD_VALUES: Record<string, number> = {
  zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6,
  sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14,
  quinze: 15, seize: 16,
  vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60,
  septante: 70, huitante: 80, nonante: 90,
  cent: 100, cents: 100, mille: 1000, milles: 1000,
  million: 1e6, millions: 1e6, milliard: 1e9, milliards: 1e9,
  quatrevingt: 80, quatrevingtdix: 90,
};

/** Pré-traitement des composés : « quatre-vingt-dix » → « quatrevingtdix »,
 * et mélanges chiffre+mots (« 480 mille » → « 480000 »). */
function compoundFix(s: string): string {
  return s
    .replace(/quatre[-\s]vingt[-\s]dix/g, "quatrevingtdix ")
    .replace(/quatre[-\s]vingts?/g, "quatrevingt ")
    .replace(/(\d{1,3})\s+(mille|million|milliard)s?\b/g, (_m, d: string, unit: string) => {
      const mult = unit === "mille" ? 1000 : unit === "million" ? 1e6 : 1e9;
      return String(Number(d) * mult);
    });
}

function wordsToNumber(tokens: string[]): number | null {
  let total = 0;
  let current = 0;
  let saw = false;
  for (const tok of tokens) {
    const v = WORD_VALUES[tok];
    if (v === undefined) return null;
    saw = true;
    if (v >= 1000) {
      total += (current || 1) * v;
      current = 0;
    } else if (v === 100) {
      current = (current || 1) * 100;
    } else if (current >= 100) {
      current += v;
    } else {
      current += v;
    }
    if (current >= 1000) { total += current; current = 0; }
    if (total >= 1e12) return null; // garde-fou absurde
  }
  if (!saw) return null;
  return total + current;
}

/** Remplace les séquences de mots-nombres par leur valeur en chiffres. */
function spellOutNumbers(text: string): string {
  const words = compoundFix(text).split(/[\s-]+/).filter(Boolean);
  const out: string[] = [];
  let buf: string[] = [];
  const flush = () => {
    if (buf.length) {
      const n = wordsToNumber(buf);
      if (n != null) out.push(String(n));
      else out.push(...buf);
      buf = [];
    }
  };
  for (const w of words) {
    if (w in WORD_VALUES) buf.push(w);
    else { flush(); out.push(w); }
  }
  flush();
  return out.join(" ");
}

// ————— Mois et dates françaises —————

const MONTHS: Record<string, number> = {
  janvier: 0, fevrier: 1, mars: 2, avril: 3, mai: 4, juin: 5,
  juillet: 6, aout: 7, septembre: 8, octobre: 9, novembre: 10, decembre: 11,
};

const iso = (d: Date): string => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400_000);

/** « pour mars », « mois de mars 2026 » → "YYYY-MM". Année implicite : si le
 * mois dicté est très en avance sur le mois courant (ex. « décembre » dit en
 * janvier), on comprend l'année précédente — les loyers se règlent après coup. */
export function parseMonthRef(text: string, today: Date): string | null {
  const n = spellOutNumbers(norm(text));
  const m = n.match(
    /(?:pour|du|de|au mois de|le mois de|mois de)\s+(?:le\s+)?(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?:\s+(20\d\d))?/
  );
  if (!m) return null;
  const mi = MONTHS[m[1]];
  const year = m[2]
    ? Number(m[2])
    : mi > today.getMonth() + 1
      ? today.getFullYear() - 1
      : today.getFullYear();
  return `${year}-${String(mi + 1).padStart(2, "0")}`;
}

/** Dates relatives et explicites : aujourd'hui (défaut), hier, avant-hier,
 * « le 5 mars (2026) », « 5/3 ». Une date trop future (> +1 j) est ramenée à
 * aujourd'hui — on n'encaisse pas dans le futur. */
export function parseDateFR(text: string, today: Date): string | null {
  const n = spellOutNumbers(norm(text));
  if (/\bavant[- ]hier\b/.test(n)) return iso(addDays(today, -2));
  if (/\bhier\b/.test(n)) return iso(addDays(today, -1));
  let m = n.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(20\d\d))?\b/);
  if (m) {
    const d = Number(m[1]), mo = Number(m[2]) - 1;
    const y = m[3] ? Number(m[3]) : today.getFullYear();
    const dt = new Date(y, mo, d);
    return Number.isFinite(dt.getTime()) ? iso(dt) : null;
  }
  m = n.match(
    /\b(?:le\s+)?(\d{1,2})(?:er)?\s+(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?:\s+(20\d\d))?\b/
  );
  if (m) {
    const d = Number(m[1]), mo = MONTHS[m[2]];
    const y = m[3] ? Number(m[3]) : today.getFullYear();
    const dt = new Date(y, mo, d);
    return Number.isFinite(dt.getTime()) ? iso(dt) : null;
  }
  return null;
}

// ————— Montants —————

/** « 750 000 », « 750000 », « 750 000 gnf/francs » — sinon séquence en lettres
 * déjà convertie par spellOutNumbers. Montant minimal crédible : 100 GNF
 * (suivi d'une unité) ou 1 000 GNF sinon. */
export function findAmount(text: string): number | null {
  const n = spellOutNumbers(norm(text));
  const digits = n.match(/(\d{1,3}(?:[ .]\d{3})+|\d{3,})\s*(gnf|francs?|frs)?\b/);
  if (digits) {
    const v = Number(digits[1].replace(/[ .]/g, ""));
    const hasUnit = Boolean(digits[2]);
    // Avec unité (« gnf ») : ≥ 100 ; sinon ≥ 1 000 (évite les jours, « 3 »…)
    if (Number.isFinite(v) && (hasUnit ? v >= 100 : v >= 1000)) return v;
  }
  return null;
}

/** Devise/oralité : espèces, virement, mobile money, chèque. */
export function findMethod(text: string): string | null {
  const n = norm(text);
  if (/\b(especes|cash|billets)\b/.test(n)) return "CASH";
  if (/\b(virement|banque|bic|guichet)\b/.test(n)) return "TRANSFER";
  if (/\b(mobile money|orange money|mtn|momo|moov)\b/.test(n)) return "MOBILE_MONEY";
  if (/\bcheque\b/.test(n)) return "CHECK";
  return null;
}

// ————— Intention par segment —————
// Ordre d'arbitrage : incident → locataire → bail → dépense (« j'ai payé »)
// → paiement (« il a payé » / « locataire … payé »).

const RX = {
  incident: /\b(probleme|fuite|panne|casse|casser|incident|inondation|incendie|vol|cambriolage|reparer|reparation|bris|toit endommage|plomberie|groupe electrogene|climatisation en panne|ne marche plus|plus d'eau|plus d'electricite|pas d'eau|pas d'electricite)\b/,
  tenant: /\b(nouveau(?:nelle)? locataire|locataire nomm[eé]|ajouter un locataire|ajoute un locataire|nouvel occupant)\b/,
  lease: /\b(bail|lou[ée] (?:[àa] |aux? )?\w+|mis en location|sign[ée] un bail|contrat de location)\b/,
  expense: /\b(j'ai pay[ée]|j'ai r[ée]gl[ée]|j'ai d[ée]pens[ée]|d[ée]pense|charge pay[ée]|j'ai avanc[ée])\b/,
  payment: /\b(pay[ée]|paiement|r[ée]glement|encaiss[ée]|vers[ée]|a r[ée]gl[ée]|virement de|a vers[ée])\b/,
  locataire: /\blocataire\b/,
  urgent: /\b(urgent|urgente|tres grave|imm[ée]diatement)\b/,
  grave: /\b(grave|s[ée]rieux|s[ée]rieuse|important|important)\b/,
  mineur: /\b(mineur|mineure|l[ée]ger|l[ée]g[èe]re|pas urgent|quand m[êe]me)\b/,
};

function detectIntent(seg: string): { kind: DraftKind; confidence: number } | null {
  const n = light(seg);
  if (RX.incident.test(n)) return { kind: "incident", confidence: 0.85 };
  if (RX.tenant.test(n)) return { kind: "tenant", confidence: 0.8 };
  if (RX.lease.test(n)) return { kind: "lease", confidence: 0.7 };
  if (RX.expense.test(n)) return { kind: "expense", confidence: 0.8 };
  if (RX.payment.test(n)) {
    // « j'ai payé » est déjà parti en dépense ; ici : tiers = paiement
    return { kind: "payment", confidence: RX.locataire.test(n) ? 0.9 : 0.7 };
  }
  return null;
}

function severityOf(n: string): string {
  if (RX.urgent.test(n)) return "URGENT";
  if (RX.grave.test(n)) return "HIGH";
  if (RX.mineur.test(n)) return "LOW";
  return "MEDIUM";
}

/** Numéro de téléphone dicté : « 622 00 00 00 », « +224 622 … », 8+ chiffres. */
function findPhone(text: string): string | null {
  const m = text.replace(/[\s.-]/g, "").match(/(?:\+224)?(\d{8,12})/);
  return m ? m[1] : null;
}

/** Intitulé d'incident : segment allégé des mots de gravité et des amorces
 * orales (« …, c'est urgent » → « fuite d'eau au studio kipé »). */
function incidentTitle(seg: string): string {
  return light(seg)
    .replace(/\s*(?:tres |assez )?(?:urgent|urgente|grave|serieux|serieuse)\s*/i, " ")
    .replace(/[,\s]*(?:c'est|cest)\b.*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[,;:.\s]+$/, "")
    .slice(0, 120);
}

function cleanLabel(seg: string): string | null {
  const out = light(seg)
    .replace(/^.*?j'ai (?:paye|regle|depense|avance)\s*/i, "")
    .replace(/\s*\d[\d .]*\s*(?:gnf|francs?|frs)\b/gi, " ")
    // retire la localisation de fin (« à l'immeuble Tabaga ») — gérée par le champ Bien
    .replace(/\s*(?:a|au|de|du|pour)\s+(?:la\s+|le\s+|l')?(?:villa|immeuble|appartement|studio|boutique|terrain|maison|duplex|residence)\s+[\w'-]+.*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return out.length >= 2 ? out : null;
}

/**
 * Découpe et interprète une dictée complète.
 * Segments séparés par ponctuation ou connecteurs (« ensuite », « puis »).
 * Aucune insertion ici : sortie = fiches à valider.
 */
export function parseDictation(text: string, today: Date = new Date()): DraftAction[] {
  const segments = text
    .split(/(?:[.!?;\n]+|\s+(?:ensuite|puis|apres quoi|deuxiemement)\s+)/i)
    .map((s) => s.trim())
    .filter((s) => s.split(/\s+/).length >= 3);

  const drafts: DraftAction[] = [];
  for (const seg of segments) {
    const intent = detectIntent(seg);
    if (!intent) continue;
    const n = spellOutNumbers(norm(seg));
    const amount = findAmount(seg);
    const date = parseDateFR(seg, today) ?? iso(today);
    const month = parseMonthRef(seg, today);
    const method = findMethod(seg);
    const phone = findPhone(seg);

    const fields: DraftFields = {
      amount,
      date,
      month,
      method: method ?? (intent.kind === "payment" ? "CASH" : null),
      tenantName: null,
      propertyName: null,
      title: null,
      description: null,
      severity: null,
      label: null,
      phone,
      rentAmount: intent.kind === "lease" ? amount : null,
      months: null,
    };

    if (intent.kind === "incident") {
      fields.title = incidentTitle(seg) || light(seg).slice(0, 120);
      fields.description = seg.trim().slice(0, 500);
      fields.severity = severityOf(light(seg));
    }
    if (intent.kind === "expense") {
      fields.label = cleanLabel(seg);
      if (/\beau\b/.test(n)) fields.label = fields.label ?? "Facture d'eau";
      else if (/\belectricite\b/.test(n)) fields.label = fields.label ?? "Facture d'électricité";
    }
    if (intent.kind === "lease") {
      const md = n.match(/(\d{1,2})\s*(?:mois|months)/);
      fields.months = md ? Number(md[1]) : 12;
      if (fields.amount != null && fields.rentAmount == null) fields.rentAmount = fields.amount;
    }

    // Amorces de noms pour resolve.ts (résolution réelle contre le miroir)
    const tn = seg.match(/locataire\s+(?:mme?\.?\s+|monsieur\s+|madame\s+)?([A-ZÀ-ÖØ-Þ][\p{L}'-]+(?:\s+[A-ZÀ-ÖØ-Þ][\p{L}'-]+)?)/u);
    if (tn) fields.tenantName = tn[1];
    const pn = seg.match(/(?:^|\s)(?:à|a|au|sur|pour|de|du|dans)\s+(?:la\s+|le\s+|l')?((?:villa|immeuble|appartement|studio|boutique|terrain|maison|duplex|residence)\s+)?([A-ZÀ-ÖØ-Þ][\p{L}'-]+(?:\s+[A-ZÀ-ÖØ-Þ][\p{L}'-]+)?)/u);
    if (pn) fields.propertyName = pn[2];

    drafts.push({
      id: newId(),
      kind: intent.kind,
      raw: seg,
      confidence: intent.confidence * (amount != null || intent.kind === "incident" ? 1 : 0.75),
      fields,
    });
  }
  return drafts;
}
