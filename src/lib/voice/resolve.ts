// ————— Résolution des fiches dictées contre le miroir local —————
// Associe les noms dictés (locataires, biens) aux vraies entités de la base
// Dexie, choisit le bail actif et l'échéance du mois visé. Chaque correspond
// reste « à confirmer » : la fiche n'est JAMAIS insérée sans validation.
"use client";

import { norm, type DraftAction } from "./parse";
import { tables } from "@/lib/offline/db";

interface Row {
  id: string;
  deletedAt?: string | null;
}

interface TenantRow extends Row {
  name: string;
}

interface PropRow extends Row {
  name: string;
  reference?: string | null;
}

interface LeaseRow extends Row {
  propertyId: string;
  tenantId: string;
  status: string;
}

interface DueRow extends Row {
  leaseId: string;
  dueDate: string; // ISO
  amount: number;
  paidAmount: number;
  status: string;
}

export interface ResolvedDraft extends DraftAction {
  ids: {
    tenantId?: string;
    propertyId?: string;
    leaseId?: string;
    dueIds?: string[];
  };
  resolved: {
    tenantName?: string;
    propertyName?: string;
    monthCount?: number; // échéances trouvées pour le mois visé
  };
  missing: string[]; // libellés FR des infos manquantes avant validation
}

/** Distance d'édition bornée (noms courts). */
function lev(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev = new Array(b.length + 1).fill(0).map((_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** Un nom connu (≥ 4 lettres, normalisé) apparaît-il dans le segment ? */
function nameInSegment(name: string, segNorm: string): boolean {
  const n = norm(name);
  return n.length >= 4 && segNorm.includes(n);
}

/** Correspondance floue nom dicté ↔ nom connu (tolère une lettre fausse). */
function fuzzyNameMatch(dictated: string | null | undefined, name: string): boolean {
  if (!dictated) return false;
  const a = norm(dictated);
  const b = norm(name);
  if (a.length < 3 || b.length < 3) return false;
  if (b.includes(a) || a.includes(b)) return true;
  // tolérance lettre fausse sur le nom le plus court
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  for (let i = 0; i + short.length <= long.length; i++) {
    if (lev(short, long.slice(i, i + short.length), 2) <= 2) return true;
  }
  return false;
}

export async function resolveDrafts(drafts: DraftAction[]): Promise<ResolvedDraft[]> {
  // Lectures directes du miroir (locales, instantanées, marche hors ligne)
  const [tenantRows, propRows, leaseRows, dueRows] = await Promise.all([
    tables.tenants.toArray() as Promise<TenantRow[]>,
    tables.properties.toArray() as Promise<PropRow[]>,
    tables.leases.toArray() as Promise<LeaseRow[]>,
    tables.dues.toArray() as Promise<DueRow[]>,
  ]);
  const tenants = tenantRows.filter((t) => !t.deletedAt);
  const properties = propRows.filter((p) => !p.deletedAt);
  const leases = leaseRows.filter((l) => !l.deletedAt && l.status === "ACTIVE");
  const dues = dueRows.filter((d) => !d.deletedAt && d.status !== "PAID");

  const out: ResolvedDraft[] = [];

  for (const d of drafts) {
    const segNorm = norm(d.raw);
    const ids: ResolvedDraft["ids"] = {};
    const resolved: ResolvedDraft["resolved"] = {};
    const missing: string[] = [];

    // — Locataire : nom connu dans la phrase, puis nom dicté approximatif —
    let tenant = tenants.find((t) => nameInSegment(t.name, segNorm));
    if (!tenant && d.fields.tenantName) {
      tenant = tenants.find((t) => fuzzyNameMatch(d.fields.tenantName, t.name));
    }
    if (tenant) {
      ids.tenantId = tenant.id;
      resolved.tenantName = tenant.name;
    }

    // — Bien : nom ou référence dans la phrase, puis nom dicté —
    let property = properties.find((p) => nameInSegment(p.name, segNorm) || (!!p.reference && segNorm.includes(norm(p.reference))));
    if (!property && d.fields.propertyName) {
      property = properties.find((p) => fuzzyNameMatch(d.fields.propertyName, p.name));
    }
    if (property) {
      ids.propertyId = property.id;
      resolved.propertyName = property.name;
    }

    // — Paiement : bail actif du locataire (ou du bien), échéance du mois —
    if (d.kind === "payment") {
      let lease = tenant
        ? leases.filter((l) => l.tenantId === tenant.id)
        : property
          ? leases.filter((l) => l.propertyId === property.id)
          : [];
      if (tenant && property) {
        const narrowed = lease.filter((l) => l.propertyId === property!.id);
        if (narrowed.length) lease = narrowed;
      }
      if (lease.length === 1 || (lease.length > 1 && d.fields.month)) {
        const chosen = d.fields.month
          ? lease.find((l) => dues.some((du) => du.leaseId === l.id && monthOf(du.dueDate) === d.fields.month))
            ?? lease[0]
          : lease[0];
        ids.leaseId = chosen.id;
        ids.propertyId = ids.propertyId ?? chosen.propertyId;
        const monthDues = dues
          .filter((du) => du.leaseId === chosen.id && (!d.fields.month || monthOf(du.dueDate) === d.fields.month))
          .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
        if (monthDues.length) {
          ids.dueIds = monthDues.map((du) => du.id);
          resolved.monthCount = monthDues.length;
        }
      } else if (lease.length > 1) {
        // plusieurs baux actifs : l'utilisateur départage sur la fiche
        missing.push("Plusieurs baux actifs — confirmez le bail concerné");
      }
      if (d.fields.amount == null) missing.push("Montant");
      if (!ids.leaseId && !ids.propertyId && !ids.dueIds) missing.push("Locataire ou bien concerné");
    }

    // — Incident : l'intitulé existe toujours (extrait du segment) —
    if (d.kind === "incident") {
      if (!d.fields.title) missing.push("Intitulé");
    }

    // — Dépense : montant + libellé —
    if (d.kind === "expense") {
      if (d.fields.amount == null) missing.push("Montant");
      if (!d.fields.label) missing.push("Libellé");
    }

    // — Locataire : un nom à créer —
    if (d.kind === "tenant") {
      if (!d.fields.tenantName) missing.push("Nom du locataire");
    }

    // — Bail : bien + locataire + loyer —
    if (d.kind === "lease") {
      if (!ids.propertyId) missing.push("Bien concerné");
      if (!ids.tenantId) missing.push("Locataire (à créer si besoin)");
      if (d.fields.rentAmount == null) missing.push("Montant du loyer");
    }

    out.push({ ...d, ids, resolved, missing });
  }
  return out;
}

function monthOf(isoDate: string): string {
  return isoDate.slice(0, 7);
}
