// Moteur de calcul financier — coût de revient, plus-value, rendements, amortissement, occupation
//
// Le cœur (computeAllMetricsFromRows) est une fonction PURE sur tableaux :
//   - le serveur l'appelle via le wrapper Prisma computeAllMetrics() ;
//   - le client hors ligne l'appelle sur les lignes IndexedDB (local-api.ts).
// Une seule implémentation = zéro dérive de calcul serveur / local.
import { db } from "@/lib/db";
import type { PropertyMetrics, ActiveLeaseInfo } from "@/lib/types";

const DAY = 86400000;
const MONTH_MS = 30.44 * DAY;

/** Normalise une date Prisma (Date) ou sync (chaîne ISO). */
export function D(v: Date | string | null | undefined): Date {
  return v instanceof Date ? v : new Date(v ?? 0);
}

/** Lignes brutes acceptées par le moteur pur (dates Date ou ISO). */
export interface MetricsRows {
  properties: Array<{ id: string; parentId: string | null; type: string; purpose: string | null; status: string | null; currentValue: number | null; targetRent: number | null; address?: string | null; city?: string | null; areaSqm?: number | null; photoUrl?: string | null; description?: string | null; acquisitionMode?: string | null; createdAt: Date | string }>;
  costs: Array<{ propertyId: string; amount: number; rate: number | null; date: Date | string }>;
  charges: Array<{ propertyId: string; amount: number; rate: number | null; status: string; date: Date | string }>;
  leases: Array<{ id: string; propertyId: string; tenantId: string; status: string; frequency: string; rentAmount: number; startDate: Date | string; endDate: Date | string; dueDay: number }>;
  payments: Array<{ propertyId: string | null; amount: number; date: Date | string }>;
  sales: Array<{ propertyId: string; salePrice: number; fees: number; saleDate: Date | string }>;
  docs: Array<{ propertyId: string | null }>;
  tenants: Array<{ id: string; name: string }>;
}

function inLast12m(d: Date, now: Date): boolean {
  return d.getTime() >= now.getTime() - 365 * DAY;
}

/** Checklist de complétude du dossier (0-100) */
function completeness(p: {
  address?: string | null;
  city?: string | null;
  areaSqm?: number | null;
  photoUrl?: string | null;
  description?: string | null;
  targetRent?: number | null;
  purpose?: string | null;
  acquisitionMode?: string | null;
}, docsCount: number, costsCount: number, hasLease: boolean): number {
  let score = 0;
  if (p.address) score += 10;
  if (p.city) score += 5;
  if (p.areaSqm) score += 10;
  if (p.photoUrl) score += 10;
  if (p.description) score += 5;
  if (p.purpose && p.purpose !== "PENDING") score += 10;
  if (p.acquisitionMode) score += 5;
  if (costsCount > 0) score += 20;
  score += Math.min(15, docsCount * 5);
  if (hasLease) score += 10;
  return Math.min(100, score);
}

export interface RawPropertyMetrics extends PropertyMetrics {
  // champs internes pour consolidation
  _rentsMonth: number;
  _chargesMonth: number;
  _hasActiveLease: boolean;
  _isRentalUnit: boolean;
  _lastLeaseEnd: Date | null;
}

export function emptyMetrics(): PropertyMetrics {
  return {
    costsTotal: 0, chargesTotal: 0, charges12m: 0, rentsTotal: 0, rents12m: 0,
    netResult12m: 0, grossYield: null, netYield: null, amortMonths: null,
    amortProgress: 0, occupancyRate: null, vacancyLossMonthly: 0, unitCount: 0,
    rentedUnits: 0, dossierCompleteness: 0, capitalGain: null, capitalGainPct: null,
    holdingMonths: null, currentValue: null,
  };
}

export interface MetricsBundle {
  metrics: Map<string, RawPropertyMetrics>;
  activeLeases: Map<string, ActiveLeaseInfo>;
  childrenOf: Map<string, string[]>;
}

/** Calcule les métriques brutes de chaque bien puis consolide vers les parents — CŒUR PUR (serveur ET client hors ligne). */
export function computeAllMetricsFromRows(rows: MetricsRows): MetricsBundle {
  const { properties, costs, charges, leases, payments, sales, docs, tenants } = rows;
  const now = new Date();
  const ym12 = new Date(now.getTime() - 365 * DAY);

  const metrics = new Map<string, RawPropertyMetrics>();
  const activeLeases = new Map<string, ActiveLeaseInfo>();
  const childrenOf = new Map<string, string[]>();

  for (const p of properties) {
    metrics.set(p.id, {
      ...emptyMetrics(),
      _rentsMonth: 0, _chargesMonth: 0, _hasActiveLease: false,
      _isRentalUnit: false, _lastLeaseEnd: null,
      currentValue: p.currentValue ?? null,
    });
    if (p.parentId) {
      const arr = childrenOf.get(p.parentId) ?? [];
      arr.push(p.id);
      childrenOf.set(p.parentId, arr);
    }
  }

  // Coûts (coût de revient)
  const firstCostDate = new Map<string, Date>();
  for (const c of costs) {
    const m = metrics.get(c.propertyId);
    if (!m) continue;
    const amt = c.amount * (c.rate || 1);
    m.costsTotal += amt;
    const d = D(c.date);
    if (!firstCostDate.has(c.propertyId) || d < firstCostDate.get(c.propertyId)!) {
      firstCostDate.set(c.propertyId, d);
    }
  }

  // Charges — SEULEMENT les charges PAYÉES (trésorerie réelle) : chargesTotal
  // et charges12m alimentent les rendements ET la plus-value, tous deux basés
  // sur l'argent réellement sorti (une charge à payer n'est pas encore une dépense).
  for (const ch of charges) {
    const m = metrics.get(ch.propertyId);
    if (!m) continue;
    if (ch.status !== "PAID") continue;
    const amt = ch.amount * (ch.rate || 1);
    m.chargesTotal += amt;
    const d = D(ch.date);
    if (inLast12m(d, now)) m.charges12m += amt;
  }

  // Baux actifs → occupation, loyer courant
  for (const l of leases) {
    const s = D(l.startDate), e = D(l.endDate);
    const active = l.status === "ACTIVE" && s <= now && now <= e;
    if (active) {
      const monthly = l.frequency === "MONTHLY" ? l.rentAmount : l.frequency === "QUARTERLY" ? l.rentAmount / 3 : l.frequency === "YEARLY" ? l.rentAmount / 12 : l.rentAmount;
      activeLeases.set(l.propertyId, {
        leaseId: l.id, tenantName: "", rentAmount: l.rentAmount,
        endDate: e.toISOString(), dueDay: l.dueDay,
      });
      const m = metrics.get(l.propertyId);
      if (m) {
        m._hasActiveLease = true;
        m._rentsMonth += monthly;
      }
    }
    const m2 = metrics.get(l.propertyId);
    if (m2 && (!m2._lastLeaseEnd || e > m2._lastLeaseEnd)) m2._lastLeaseEnd = e;
  }

  // Paiements (loyers encaissés) — via propertyId
  for (const pay of payments) {
    if (!pay.propertyId) continue;
    const m = metrics.get(pay.propertyId);
    if (!m) continue;
    const amt = pay.amount;
    m.rentsTotal += amt;
    const d = D(pay.date);
    if (inLast12m(d, now)) m.rents12m += amt;
  }

  // Occupation par unité
  for (const p of properties) {
    const m = metrics.get(p.id)!;
    if (p.type === "LAND") continue;
    if (p.parentId) {
      // unité : louée / vacante
      m._isRentalUnit = true;
      m.occupancyRate = m._hasActiveLease ? 1 : 0;
      if (!m._hasActiveLease && (p.purpose === "RENTAL" || p.targetRent)) {
        m.vacancyLossMonthly = p.targetRent ?? 0;
      }
    }
  }
  // Consolidation : remonter à la racine puis sommer récursivement (avec mémo)
  const consolidated = new Set<string>();
  function consolidate(id: string): RawPropertyMetrics {
    if (consolidated.has(id)) return metrics.get(id)!;
    consolidated.add(id);
    const m = metrics.get(id)!;
    for (const cid of childrenOf.get(id) ?? []) {
      const c = consolidate(cid);
      m.unitCount += 1;
      m.rentedUnits += c._hasActiveLease ? 1 : 0;
      m.costsTotal += c.costsTotal;
      m.chargesTotal += c.chargesTotal;
      m.charges12m += c.charges12m;
      m.rentsTotal += c.rentsTotal;
      m.rents12m += c.rents12m;
      m.vacancyLossMonthly += c.vacancyLossMonthly;
      if (!firstCostDate.has(id) && firstCostDate.has(cid)) {
        firstCostDate.set(id, firstCostDate.get(cid)!);
      }
    }
    return m;
  }
  for (const p of properties) {
    if (consolidated.has(p.id)) continue;
    // remonter à la racine
    let root = p;
    const seen = new Set<string>();
    while (root.parentId && !seen.has(root.id)) {
      seen.add(root.id);
      const parent = properties.find((x) => x.id === root.parentId);
      if (!parent) break;
      root = parent;
    }
    consolidate(root.id);
  }

  // Indicateurs dérivés
  const docsByProp = new Map<string, number>();
  for (const d of docs) {
    if (!d.propertyId) continue;
    docsByProp.set(d.propertyId, (docsByProp.get(d.propertyId) ?? 0) + 1);
  }
  const soldProp = new Map(sales.map((s) => [s.propertyId, s]));

  for (const p of properties) {
    const m = metrics.get(p.id)!;
    m.netResult12m = m.rents12m - m.charges12m;
    m.grossYield = m.costsTotal > 0 ? m.rents12m / m.costsTotal : null;
    m.netYield = m.costsTotal > 0 ? m.netResult12m / m.costsTotal : null;
    m.amortMonths =
      m.netResult12m > 0 && m.costsTotal > 0
        ? Math.ceil(m.costsTotal / (m.netResult12m / 12))
        : null;
    m.amortProgress = m.costsTotal > 0 ? Math.min(1, m.rentsTotal / m.costsTotal) : 0;
    if (m.unitCount > 0) {
      m.occupancyRate = m.rentedUnits / m.unitCount;
    } else if (p.parentId === null && (p.type !== "LAND")) {
      m.occupancyRate = m._hasActiveLease ? 1 : p.purpose === "RENTAL" ? 0 : null;
    }
    const sale = soldProp.get(p.id);
    if (sale) {
      // chargesTotal ne compte que les charges payées (cf. boucle ci-dessus)
      const costOfOwnership = m.costsTotal + m.chargesTotal;
      m.capitalGain = sale.salePrice - sale.fees - costOfOwnership;
      m.capitalGainPct = costOfOwnership > 0 ? m.capitalGain / costOfOwnership : null;
      const start = firstCostDate.get(p.id) ?? D(p.createdAt);
      m.holdingMonths = Math.max(0, (D(sale.saleDate).getTime() - start.getTime()) / MONTH_MS);
    }
    const costsCount = costs.filter((c) => c.propertyId === p.id).length;
    const hasLease = leases.some((l) => l.propertyId === p.id);
    m.dossierCompleteness = completeness(
      p, docsByProp.get(p.id) ?? 0, costsCount, hasLease
    );
  }

  // noms de locataires pour les baux actifs
  const tenantNames = new Map(tenants.map((t) => [t.id, t.name]));
  for (const info of activeLeases.values()) {
    const l = leases.find((x) => x.id === info.leaseId);
    if (l) info.tenantName = tenantNames.get(l.tenantId) ?? "—";
  }

  return { metrics, activeLeases, childrenOf };
}

/** Wrapper serveur : charge les lignes Prisma puis délègue au cœur pur. */
export async function computeAllMetrics(agencyId: string): Promise<MetricsBundle> {
  const [properties, costs, charges, leases, payments, sales, docs, tenants] = await Promise.all([
    db.property.findMany({ where: { agencyId } }),
    db.cost.findMany({ where: { agencyId } }),
    db.charge.findMany({ where: { agencyId } }),
    db.lease.findMany({ where: { agencyId } }),
    db.payment.findMany({ where: { agencyId } }),
    db.sale.findMany({ where: { agencyId, status: "SOLD" } }),
    db.doc.findMany({ where: { agencyId }, select: { propertyId: true } }),
    db.tenant.findMany({ where: { agencyId } }),
  ]);
  return computeAllMetricsFromRows({ properties, costs, charges, leases, payments, sales, docs, tenants });
}

export function toPublicMetrics(m: RawPropertyMetrics): PropertyMetrics {
  const { _rentsMonth, _chargesMonth, _hasActiveLease, _isRentalUnit, _lastLeaseEnd, ...pub } = m;
  return pub;
}

/** Jauge d'amortissement : années lisibles */
export function amortLabel(months: number | null): string {
  if (months == null || !isFinite(months)) return "—";
  if (months < 1) return "Moins d'un mois";
  if (months < 24) return `${Math.round(months)} mois`;
  const years = months / 12;
  return `${years.toFixed(1).replace(".", ",")} ans`;
}
