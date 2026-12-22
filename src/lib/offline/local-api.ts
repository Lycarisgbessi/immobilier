// ————— Moteur de lectures local (offline-first) —————
// Répond aux mêmes routes que l'API serveur, depuis le miroir IndexedDB.
// Les calculs métier passent par les MÊMES fonctions pures que le serveur
// (calc.computeAllMetricsFromRows) — zéro dérive de calcul.
//
// Frontière de sécurité : ce module lit UNIQUEMENT la base locale Dexie du
// tenant (agencyId filtré à la source) — aucune lecture réseau, aucun accès
// au système de fichiers, aucune variable d'environnement.
//
// Frontière délibérée (v1) : les routes qui exigent le serveur (auth, JWT,
// inscription SaaS, utilisateurs, mot de passe, licences) ne sont PAS
// émulées — client.ts retombe alors sur le réseau et l'utilisateur voit
// un message clair si hors ligne.
import { tables, getMeta } from "./db";
import { computeAllMetricsFromRows, toPublicMetrics, D } from "@/lib/calc";

export class LocalError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const DAY = 86400000;

export interface SessionUser {
  id: string; name: string; email: string; role: string;
  ownerId?: string | null; isAdmin?: boolean; isStaff?: boolean;
}

type Row = Record<string, unknown>;

/** Le miroir est-il prêt (au moins un téléchargement complet) ? */
export async function mirrorReady(): Promise<boolean> {
  return (await getMeta("mirrorReady")) === true;
}

/** Minuit du jour (heure locale) — même convention que lib/schedule.ts. */
function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function monthLabelFr(d: Date): string {
  return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(d);
}

function iso(v: unknown): string {
  return D(v as Date).toISOString();
}

/** Statut effectif d'une échéance : UPCOMING passée = LATE (transition à la lecture). */
function effStatus(due: Row): string {
  if (due.status === "UPCOMING" && D(due.dueDate as Date) < startOfToday()) return "LATE";
  return String(due.status ?? "");
}

// ───── Instantané typé du miroir (une lecture par table, filtrée) ─────
export interface Snapshot {
  agencyId: string;
  user: SessionUser | null;
  agency: Row;
  properties: Row[]; owners: Row[]; tenants: Row[]; leases: Row[];
  dues: Row[]; payments: Row[]; invoices: Row[]; sales: Row[];
  charges: Row[]; costs: Row[]; docs: Row[]; txs: Row[];
  accounts: Row[]; taxes: Row[]; fxRates: Row[]; incidents: Row[];
  saleInstallments: Row[];
  metrics: ReturnType<typeof computeAllMetricsFromRows>;
}

async function alive(table: string, agencyId: string): Promise<Row[]> {
  const rows = ((await tables[table].toArray()) as Row[]).filter(
    (r) => r.agencyId === agencyId && !r.deletedAt
  );
  return rows;
}

let snapshotCache: { at: number; s: Snapshot } | null = null;
const SNAP_TTL = 4_000; // évite de relire toute la base à chaque requête d'une même page

export async function snapshot(force = false): Promise<Snapshot> {
  if (!force && snapshotCache && Date.now() - snapshotCache.at < SNAP_TTL) return snapshotCache.s;
  const agencyRow = ((await getMeta("agencyRow")) as Row) ?? null;
  if (!agencyRow?.id) throw new LocalError("Aucune agence locale — connectez-vous en ligne une première fois.", 401);
  const user = ((await getMeta("sessionUser")) as SessionUser | null) ?? null;
  const agencyId = String(agencyRow.id);
  const [properties, owners, tenants, leases, dues, payments, invoices, sales, charges, costs, docs, txs, accounts, taxes, fxRates, incidents, saleInstallments] =
    await Promise.all([
      alive("properties", agencyId), alive("owners", agencyId), alive("tenants", agencyId),
      alive("leases", agencyId), alive("dues", agencyId), alive("payments", agencyId),
      alive("invoices", agencyId), alive("sales", agencyId), alive("charges", agencyId),
      alive("costs", agencyId), alive("docs", agencyId), alive("txs", agencyId),
      alive("accounts", agencyId), alive("taxes", agencyId), alive("fxRates", agencyId),
      alive("incidents", agencyId), alive("saleInstallments", agencyId),
    ]);
  const s: Snapshot = {
    agencyId, user, agency: agencyRow,
    properties, owners, tenants, leases, dues, payments, invoices, sales,
    charges, costs, docs, txs, accounts, taxes, fxRates, incidents,
    saleInstallments,
    metrics: computeAllMetricsFromRows({
      properties: properties as never, costs: costs as never, charges: charges as never,
      leases: leases as never, payments: payments as never,
      sales: sales.filter((x) => x.status === "SOLD") as never,
      docs: docs as never, tenants: tenants as never,
    }),
  };
  snapshotCache = { at: Date.now(), s };
  return s;
}

/** Invalide le cache d'instantané après une écriture locale. */
export function invalidateSnapshot(): void {
  snapshotCache = null;
}

// ───── Périmètre propriétaire (cloisonnement) ─────
function ownerPropIds(s: Snapshot): Set<string> | null {
  if (!s.user?.ownerId) return null;
  const oid = s.user.ownerId;
  const ids = new Set<string>();
  for (const p of s.properties) {
    if (p.ownerId === oid || (p.parentId && s.properties.find((q) => q.id === p.parentId)?.ownerId === oid)) {
      ids.add(String(p.id));
    }
  }
  return ids;
}
function inOwnerScope(s: Snapshot, propertyId: unknown, scope: Set<string> | null): boolean {
  if (!scope) return true;
  if (!propertyId) return false;
  return scope.has(String(propertyId));
}

// ───── Joins utilitaires ─────
function propNames(s: Snapshot): Map<string, string> {
  return new Map(s.properties.map((p) => [String(p.id), String(p.name ?? "")]));
}
function tenantNames(s: Snapshot): Map<string, string> {
  return new Map(s.tenants.map((t) => [String(t.id), String(t.name ?? "")]));
}

function parseJson(v: unknown, fallback: unknown): unknown {
  if (typeof v !== "string" || !v) return fallback;
  try { return JSON.parse(v); } catch { return fallback; }
}

// ───── Routeur GET local ─────
export async function localGet(route: string): Promise<unknown> {
  const url = new URL(route, "http://local");
  const p = url.pathname;
  const q = url.searchParams;
  const seg = p.split("/").filter(Boolean); // ex. ["api","leases","cuid"]

  // Session et habillage — servis depuis la méta locale (stockés au login)
  if (p === "/api/auth/session") {
    const user = ((await getMeta("sessionUser")) as SessionUser | null) ?? null;
    return { user };
  }
  if (p === "/api/bootstrap") {
    const a = ((await getMeta("agencyRow")) as Row) ?? null;
    if (!a) throw new LocalError("Aucune agence locale", 401);
    return {
      agency: {
        id: a.id, name: a.name, monogram: a.monogram, accentColor: a.accentColor,
        currency: a.currency, address: a.address, phone: a.phone, email: a.email,
        legalMentions: a.legalMentions, invoicePrefix: a.invoicePrefix,
        receiptPrefix: a.receiptPrefix, lockedUntil: a.lockedUntil ?? null,
      },
    };
  }

  const s = await snapshot();

  switch (p) {
    case "/api/settings": return localSettings(s);
    case "/api/properties": return localProperties(s);
    case "/api/owners": return localOwners(s);
    case "/api/tenants": return localTenants(s);
    case "/api/leases": return localLeases(s, q);
    case "/api/dues": return localDues(s, q);
    case "/api/payments": return localPayments(s);
    case "/api/invoices": return localInvoices(s);
    case "/api/charges": return localCharges(s, q);
    case "/api/costs": return localCosts(s, q);
    case "/api/tx": return localTx(s, q);
    case "/api/accounts": return { accounts: s.accounts.sort((a, b) => String(a.name).localeCompare(String(b.name))) };
    case "/api/docs": return localDocs(s, q);
    case "/api/incidents": return localIncidents(s, q);
    case "/api/sales": return localSales(s);
    case "/api/dashboard": return localDashboard(s, q);
    case "/api/agenda": return localAgenda(s, q);
    case "/api/alerts": return localAlerts(s);
    case "/api/search": return localSearch(s, q);
  }

  // Détails : /api/properties/[id], /api/leases/[id], /api/docs/[id]/file
  if (seg[0] === "api" && seg[1] === "properties" && seg[2]) return localPropertyDetail(s, seg[2]);
  if (seg[0] === "api" && seg[1] === "leases" && seg[2]) return localLeaseDetail(s, seg[2]);
  if (seg[0] === "api" && seg[1] === "docs" && seg[2] && seg[3] === "file") {
    const doc = s.docs.find((d) => d.id === seg[2]);
    if (!doc || !doc.dataUrl) throw new LocalError("Fichier non disponible hors ligne", 404);
    return { dataUrl: doc.dataUrl, mimeType: doc.mimeType ?? null, fileName: doc.fileName ?? null };
  }
  if (seg[0] === "api" && seg[1] === "sales" && seg[2] && seg[3] === "installments") {
    return { installments: s.saleInstallments.filter((x) => x.saleId === seg[2]) };
  }

  throw new LocalError(`Route non disponible hors ligne : ${p}`, 501);
}

// ───── Handlers ─────

function localSettings(s: Snapshot): unknown {
  if (!s.user?.isStaff) throw new LocalError("Action réservée au personnel", 403);
  const a = s.agency;
  return {
    agency: {
      id: a.id, name: a.name, monogram: a.monogram, accentColor: a.accentColor,
      currency: a.currency, address: a.address, phone: a.phone, email: a.email,
      legalMentions: a.legalMentions, invoicePrefix: a.invoicePrefix,
      receiptPrefix: a.receiptPrefix, invoiceCounter: a.invoiceCounter ?? 0,
      auditRetentionDays: a.auditRetentionDays ?? 365,
      lockedUntil: a.lockedUntil ?? null,
    },
    taxes: [...s.taxes].sort((x, y) => String(x.name).localeCompare(String(y.name))),
    fxRates: [...s.fxRates].sort((x, y) => String(x.code).localeCompare(String(y.code))),
    accounts: [...s.accounts].sort((x, y) => String(x.name).localeCompare(String(y.name))),
    users: ((s.agency.__usersCache as Row[]) ?? []),
  };
}

function localProperties(s: Snapshot): unknown {
  const ownerNames = new Map(s.owners.map((o) => [String(o.id), String(o.name)]));
  const items = [...s.properties]
    .sort((a, b) => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")))
    .map((p) => ({
      id: p.id, parentId: p.parentId, name: p.name, reference: p.reference,
      type: p.type, customType: p.customType, address: p.address, city: p.city,
      areaSqm: p.areaSqm, rooms: p.rooms, level: p.level, description: p.description,
      photoUrl: p.photoUrl, purpose: p.purpose, status: p.status,
      acquisitionMode: p.acquisitionMode, targetRent: p.targetRent,
      ownerName: p.ownerId ? ownerNames.get(String(p.ownerId)) ?? null : null,
      createdAt: iso(p.createdAt),
      metrics: toPublicMetrics(s.metrics.metrics.get(String(p.id))!),
      activeLease: s.metrics.activeLeases.get(String(p.id)) ?? null,
    }));
  return { properties: items, generatedAt: new Date().toISOString() };
}

function localPropertyDetail(s: Snapshot, id: string): unknown {
  const p = s.properties.find((x) => x.id === id);
  if (!p) throw new LocalError("Bien introuvable", 404);
  const scope = ownerPropIds(s);
  if (scope && !scope.has(id)) throw new LocalError("Bien introuvable", 404);
  const owner = p.ownerId ? s.owners.find((o) => o.id === p.ownerId) ?? null : null;
  const m = s.metrics.metrics.get(id)!;
  const children = [...s.properties]
    .filter((c) => c.parentId === id)
    .sort((a, b) => Number(a.level ?? 0) - Number(b.level ?? 0) || String(a.name).localeCompare(String(b.name)))
    .map((c) => ({
      id: c.id, parentId: c.parentId, name: c.name, reference: c.reference, type: c.type,
      customType: c.customType, address: c.address, city: c.city, areaSqm: c.areaSqm,
      rooms: c.rooms, level: c.level, description: c.description, photoUrl: c.photoUrl,
      purpose: c.purpose, status: c.status, acquisitionMode: c.acquisitionMode,
      targetRent: c.targetRent, createdAt: iso(c.createdAt),
      metrics: toPublicMetrics(s.metrics.metrics.get(String(c.id))!),
      activeLease: s.metrics.activeLeases.get(String(c.id)) ?? null,
    }));
  const docs = s.docs.filter((d) => d.propertyId === id)
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
  const costs = s.costs.filter((c) => c.propertyId === id)
    .sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")));
  const charges = s.charges.filter((c) => c.propertyId === id)
    .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  const leasesRaw = s.leases.filter((l) => l.propertyId === id)
    .sort((a, b) => String(b.startDate ?? "").localeCompare(String(a.startDate ?? "")));
  const tNames = tenantNames(s);
  const leaseIds = leasesRaw.map((l) => String(l.id));
  const dues = s.dues.filter((d) => leaseIds.includes(String(d.leaseId)))
    .sort((a, b) => String(b.dueDate ?? "").localeCompare(String(a.dueDate ?? "")));
  const paymentsRaw = s.payments.filter((x) => x.propertyId === id)
    .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  const invoicesRaw = s.invoices.filter((x) => x.propertyId === id)
    .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  const sale = s.sales.find((x) => x.propertyId === id) ?? null;
  const txs = s.txs.filter((t) => t.propertyId === id)
    .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  const accNames = new Map(s.accounts.map((a) => [String(a.id), String(a.name)]));

  // Fiche de plus-value
  const gainLines: { label: string; amount: number; kind: "out" | "in" }[] = [];
  const costsByCat = new Map<string, number>();
  for (const c of costs) costsByCat.set(String(c.category), (costsByCat.get(String(c.category)) ?? 0) + Number(c.amount) * (Number(c.rate) || 1));
  for (const [cat, amount] of costsByCat) gainLines.push({ label: cat, amount, kind: "out" });
  gainLines.push({ label: "Charges d'exploitation payées", amount: m.chargesTotal, kind: "out" });
  if (sale) {
    gainLines.push({ label: "Prix de vente", amount: Number(sale.salePrice), kind: "in" });
    if (Number(sale.fees)) gainLines.push({ label: "Frais de vente", amount: Number(sale.fees), kind: "out" });
  }

  return {
    property: {
      id: p.id, parentId: p.parentId, name: p.name, reference: p.reference, type: p.type,
      customType: p.customType, address: p.address, city: p.city, gpsLat: p.gpsLat,
      gpsLng: p.gpsLng, areaSqm: p.areaSqm, rooms: p.rooms, level: p.level,
      description: p.description, photoUrl: p.photoUrl, purpose: p.purpose, status: p.status,
      acquisitionMode: p.acquisitionMode, targetRent: p.targetRent, currentValue: p.currentValue,
      createdAt: iso(p.createdAt),
      owner: owner ? {
        id: owner.id, name: owner.name, type: owner.type, email: owner.email,
        phone: owner.phone, address: owner.address, notes: owner.notes,
      } : null,
      metrics: toPublicMetrics(m),
      activeLease: s.metrics.activeLeases.get(id) ?? null,
    },
    children, docs, costs, charges,
    leases: leasesRaw.map((l) => ({
      id: l.id, propertyId: l.propertyId, propertyName: p.name, tenantId: l.tenantId,
      tenantName: tNames.get(String(l.tenantId)) ?? "—",
      startDate: iso(l.startDate), endDate: iso(l.endDate),
      renewal: l.renewal, rentAmount: l.rentAmount, chargesAmount: l.chargesAmount,
      currency: l.currency, frequency: l.frequency, dueDay: l.dueDay, deposit: l.deposit,
      advance: l.advance, chargesIncluded: l.chargesIncluded, clauses: l.clauses,
      status: l.status, notes: l.notes,
      duesCount: dues.filter((d) => d.leaseId === l.id).length,
      paidCount: dues.filter((d) => d.leaseId === l.id && d.status === "PAID").length,
      lateCount: dues.filter((d) => d.leaseId === l.id && effStatus(d) === "LATE").length,
    })),
    dues,
    payments: paymentsRaw.map((pay) => ({
      id: pay.id, leaseId: pay.leaseId, dueId: pay.dueId, propertyId: pay.propertyId,
      propertyName: p.name, tenantName: pay.tenantId ? tNames.get(String(pay.tenantId)) ?? null : null,
      amount: pay.amount, currency: pay.currency, method: pay.method,
      reference: pay.reference, date: iso(pay.date), notes: pay.notes,
      invoiceNumber: pay.invoiceId ? s.invoices.find((i) => i.id === pay.invoiceId)?.number ?? null : null,
    })),
    invoices: invoicesRaw.map((inv) => ({
      id: inv.id, number: inv.number, type: inv.type, leaseId: inv.leaseId,
      tenantId: inv.tenantId,
      tenantName: leasesRaw.find((l) => l.id === inv.leaseId)
        ? tNames.get(String(leasesRaw.find((l) => l.id === inv.leaseId)!.tenantId)) ?? inv.clientName
        : inv.clientName,
      propertyId: inv.propertyId, propertyName: p.name, date: inv.date,
      periodLabel: inv.periodLabel, status: inv.status, subtotal: inv.subtotal,
      taxes: parseJson(inv.taxesJson, []) as unknown[],
      total: inv.total, currency: inv.currency, clientName: inv.clientName,
      clientInfo: inv.clientInfo, notes: inv.notes,
      lines: parseJson(inv.linesJson, []) as unknown[],
      paymentId: inv.paymentId,
    })),
    sale: sale ? {
      id: sale.id, propertyId: sale.propertyId, propertyName: p.name,
      buyerName: sale.buyerName, buyerPhone: sale.buyerPhone, buyerEmail: sale.buyerEmail,
      listPrice: sale.listPrice, listDate: sale.listDate, salePrice: sale.salePrice,
      saleDate: sale.saleDate, fees: sale.fees, paymentMode: sale.paymentMode,
      status: sale.status, notes: sale.notes, capitalGain: m.capitalGain,
      capitalGainPct: m.capitalGainPct,
    } : null,
    txs: txs.map((t) => ({
      id: t.id, propertyId: t.propertyId, propertyName: p.name,
      accountId: t.accountId, accountName: t.accountId ? accNames.get(String(t.accountId)) ?? null : null,
      type: t.type, category: t.category, label: t.label, amount: t.amount,
      currency: t.currency, date: t.date, refType: t.refType, notes: t.notes,
    })),
    metricsDetail: { gainLines },
  };
}

function localOwners(s: Snapshot): unknown {
  if (!s.user?.isStaff) throw new LocalError("Action réservée au personnel", 403);
  return {
    owners: [...s.owners]
      .sort((a, b) => String(a.name).localeCompare(String(b.name)))
      .map((o) => ({
        id: o.id, name: o.name, type: o.type, email: o.email, phone: o.phone,
        address: o.address, notes: o.notes,
        propertyCount: s.properties.filter((p) => p.ownerId === o.id).length,
      })),
  };
}

function localTenants(s: Snapshot): unknown {
  const scope = ownerPropIds(s);
  const scopeLeases = s.leases.filter((l) => inOwnerScope(s, l.propertyId, scope));
  const now = new Date();
  const items = s.tenants
    .filter((t) => {
      if (!scope) return true;
      return scopeLeases.some((l) => l.tenantId === t.id);
    })
    .sort((a, b) => String(a.name).localeCompare(String(b.name)))
    .map((t) => {
      const myLeases = scopeLeases.filter((l) => l.tenantId === t.id);
      const myDues = s.dues.filter((d) => d.tenantId === t.id);
      const activeLeases = myLeases.filter(
        (l) => l.status === "ACTIVE" && D(l.startDate as Date) <= now && now <= D(l.endDate as Date)
      ).length;
      const totalPaid = myDues.reduce((acc, d) => acc + Number(d.paidAmount ?? 0), 0);
      const lateCount = myDues.filter((d) => effStatus(d) === "LATE" || d.status === "PARTIAL").length;
      const riskScore = Math.min(100, lateCount * 25 + (activeLeases === 0 && myLeases.length > 0 ? 10 : 0));
      return {
        id: t.id, name: t.name, type: t.type, email: t.email, phone: t.phone,
        idNumber: t.idNumber, profession: t.profession, employer: t.employer,
        guarantor: t.guarantor, address: t.address, notes: t.notes,
        activeLeases, totalPaid, lateCount, riskScore,
      };
    });
  return { tenants: items };
}

function localLeases(s: Snapshot, q: URLSearchParams): unknown {
  const status = q.get("status");
  const scope = ownerPropIds(s);
  const pNames = propNames(s);
  const tNames = tenantNames(s);
  const leases = s.leases
    .filter((l) => (!status || l.status === status) && inOwnerScope(s, l.propertyId, scope))
    .sort((a, b) => String(b.startDate ?? "").localeCompare(String(a.startDate ?? "")));
  return {
    leases: leases.map((l) => {
      const ld = s.dues.filter((d) => d.leaseId === l.id);
      return {
        id: l.id, propertyId: l.propertyId, propertyName: pNames.get(String(l.propertyId)) ?? "—",
        tenantId: l.tenantId, tenantName: tNames.get(String(l.tenantId)) ?? "—",
        startDate: l.startDate, endDate: l.endDate, renewal: l.renewal,
        rentAmount: l.rentAmount, chargesAmount: l.chargesAmount, currency: l.currency,
        frequency: l.frequency, dueDay: l.dueDay, deposit: l.deposit, advance: l.advance,
        chargesIncluded: l.chargesIncluded, clauses: l.clauses, status: l.status,
        notes: l.notes,
        duesCount: ld.length,
        paidCount: ld.filter((d) => d.status === "PAID").length,
        lateCount: ld.filter((d) => effStatus(d) === "LATE").length,
      };
    }),
  };
}

function localLeaseDetail(s: Snapshot, id: string): unknown {
  const l = s.leases.find((x) => x.id === id);
  if (!l) throw new LocalError("Bail introuvable", 404);
  const pNames = propNames(s);
  const t = s.tenants.find((x) => x.id === l.tenantId);
  const dues = s.dues.filter((d) => d.leaseId === id)
    .sort((a, b) => String(a.dueDate ?? "").localeCompare(String(b.dueDate ?? "")));
  const payments = s.payments.filter((p) => p.leaseId === id)
    .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  return {
    lease: {
      id: l.id, propertyId: l.propertyId, propertyName: pNames.get(String(l.propertyId)) ?? "—",
      tenantId: l.tenantId, tenantName: t?.name ?? "—", tenantPhone: t?.phone ?? null,
      startDate: l.startDate, endDate: l.endDate, renewal: l.renewal,
      rentAmount: l.rentAmount, chargesAmount: l.chargesAmount, currency: l.currency,
      frequency: l.frequency, dueDay: l.dueDay, deposit: l.deposit, advance: l.advance,
      chargesIncluded: l.chargesIncluded, clauses: l.clauses, status: l.status, notes: l.notes,
      depositReturnedAt: l.depositReturnedAt ?? null,
    },
    dues,
    payments: payments.map((p) => ({
      id: p.id, amount: p.amount, currency: p.currency, method: p.method,
      reference: p.reference, date: p.date, dueId: p.dueId,
      invoiceNumber: p.invoiceId ? s.invoices.find((i) => i.id === p.invoiceId)?.number ?? null : null,
    })),
  };
}

function localDues(s: Snapshot, q: URLSearchParams): unknown {
  const status = q.get("status");
  const from = q.get("from");
  const to = q.get("to");
  const scope = ownerPropIds(s);
  const pNames = propNames(s);
  const tNames = tenantNames(s);
  let dues = s.dues.filter((d) => {
    if (status && d.status !== status && !(status === "LATE" && d.status === "UPCOMING")) return false;
    if (from || to) {
      const dd = D(d.dueDate as Date).getTime();
      if (from && dd < D(from).getTime()) return false;
      if (to && dd > D(to).getTime()) return false;
    }
    return inOwnerScope(s, d.propertyId ?? s.leases.find((l) => l.id === d.leaseId)?.propertyId, scope);
  });
  // statut UPCOMING passé → LATE à la lecture (même convention que le serveur)
  if (status) dues = dues.filter((d) => effStatus(d) === status);
  dues.sort((a, b) => String(b.dueDate ?? "").localeCompare(String(a.dueDate ?? "")));
  return {
    dues: dues.map((d) => {
      const lease = s.leases.find((l) => l.id === d.leaseId);
      return {
        id: d.id, leaseId: d.leaseId, propertyId: d.propertyId,
        propertyName: d.propertyId ? pNames.get(String(d.propertyId)) ?? null
          : lease ? pNames.get(String(lease.propertyId)) ?? null : null,
        tenantId: d.tenantId, tenantName: d.tenantId ? tNames.get(String(d.tenantId)) ?? null
          : lease ? tNames.get(String(lease.tenantId)) ?? null : null,
        dueDate: d.dueDate, amount: d.amount, paidAmount: d.paidAmount, status: effStatus(d),
      };
    }),
  };
}

function localPayments(s: Snapshot): unknown {
  const scope = ownerPropIds(s);
  const pNames = propNames(s);
  const tNames = tenantNames(s);
  const payments = s.payments
    .filter((p) => inOwnerScope(s, p.propertyId ?? s.leases.find((l) => l.id === p.leaseId)?.propertyId, scope))
    .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  return {
    payments: payments.map((p) => {
      const lease = p.leaseId ? s.leases.find((l) => l.id === p.leaseId) : null;
      return {
        id: p.id, leaseId: p.leaseId, dueId: p.dueId, propertyId: p.propertyId,
        propertyName: p.propertyId ? pNames.get(String(p.propertyId)) ?? null
          : lease ? pNames.get(String(lease.propertyId)) ?? null : null,
        tenantName: p.tenantId ? tNames.get(String(p.tenantId)) ?? null
          : lease ? tNames.get(String(lease.tenantId)) ?? null : null,
        amount: p.amount, currency: p.currency, method: p.method, reference: p.reference,
        date: iso(p.date), notes: p.notes,
        invoiceNumber: p.invoiceId ? s.invoices.find((i) => i.id === p.invoiceId)?.number ?? null : null,
      };
    }),
  };
}

function localInvoices(s: Snapshot): unknown {
  if (!s.user?.isStaff) throw new LocalError("Action réservée au personnel", 403);
  const scope = ownerPropIds(s);
  const pNames = propNames(s);
  const tNames = tenantNames(s);
  const invoices = s.invoices
    .filter((inv) => inOwnerScope(s, inv.propertyId, scope))
    .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  return {
    invoices: invoices.map((inv) => {
      const lease = inv.leaseId ? s.leases.find((l) => l.id === inv.leaseId) : null;
      return {
        id: inv.id, number: inv.number, type: inv.type, leaseId: inv.leaseId,
        tenantId: inv.tenantId,
        tenantName: lease ? tNames.get(String(lease.tenantId)) ?? inv.clientName : inv.clientName,
        propertyId: inv.propertyId,
        propertyName: inv.propertyId ? pNames.get(String(inv.propertyId)) ?? null : null,
        date: inv.date, periodLabel: inv.periodLabel, status: inv.status,
        subtotal: inv.subtotal,
        taxes: parseJson(inv.taxesJson, []) as unknown[],
        total: inv.total, currency: inv.currency, clientName: inv.clientName,
        clientInfo: inv.clientInfo, notes: inv.notes,
        lines: parseJson(inv.linesJson, []) as unknown[],
        paymentId: inv.paymentId,
        refs: inv.refsJson ? parseJson(inv.refsJson, null) : null,
      };
    }),
  };
}

function localCharges(s: Snapshot, q: URLSearchParams): unknown {
  const propertyId = q.get("propertyId");
  const rebillableOnly = q.get("rebillable") === "1";
  const scope = ownerPropIds(s);
  const pNames = propNames(s);
  // Charges déjà refacturées (refsJson des factures CHARGES)
  const refacturedIds = new Set<string>();
  for (const inv of s.invoices) {
    if (!inv.refsJson) continue;
    const refs = parseJson(inv.refsJson, {}) as { chargeIds?: string[] };
    for (const cid of refs.chargeIds ?? []) refacturedIds.add(cid);
  }
  const charges = s.charges.filter((c) => {
    if (!inOwnerScope(s, c.propertyId, scope)) return false;
    if (propertyId && c.propertyId !== propertyId) return false;
    if (rebillableOnly && !(c.rebillable && c.status === "PAID" && !refacturedIds.has(String(c.id)))) return false;
    return true;
  }).sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  return {
    charges: charges.map((c) => {
      const activeLease = s.leases.find(
        (l) => l.propertyId === c.propertyId && l.status === "ACTIVE"
      );
      return {
        id: c.id, propertyId: c.propertyId,
        propertyName: c.propertyId ? pNames.get(String(c.propertyId)) ?? null : null,
        category: c.category, label: c.label, amount: c.amount, currency: c.currency,
        frequency: c.frequency, date: iso(c.date), paidBy: c.paidBy,
        rebillable: c.rebillable, status: c.status, supplier: c.supplier,
        budget: c.budget, notes: c.notes,
        tenantName: activeLease ? tNamesOf(s, activeLease.tenantId) : null,
        refactured: refacturedIds.has(String(c.id)),
      };
    }),
  };
}

function tNamesOf(s: Snapshot, tenantId: unknown): string | null {
  if (!tenantId) return null;
  const name = s.tenants.find((t) => t.id === tenantId)?.name;
  return name != null ? String(name) : null;
}

function localCosts(s: Snapshot, q: URLSearchParams): unknown {
  const propertyId = q.get("propertyId");
  const scope = ownerPropIds(s);
  const pNames = propNames(s);
  const costs = s.costs.filter((c) => {
    if (!inOwnerScope(s, c.propertyId, scope)) return false;
    if (propertyId && c.propertyId !== propertyId) return false;
    return true;
  }).sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  return {
    costs: costs.map((c) => ({
      id: c.id, propertyId: c.propertyId,
      propertyName: c.propertyId ? pNames.get(String(c.propertyId)) ?? null : null,
      category: c.category, label: c.label, amount: c.amount, currency: c.currency,
      date: c.date, vendor: c.vendor, notes: c.notes,
    })),
  };
}

function localTx(s: Snapshot, q: URLSearchParams): unknown {
  if (!s.user?.isStaff) throw new LocalError("Action réservée au personnel", 403);
  const type = q.get("type");
  const propertyId = q.get("propertyId");
  const from = q.get("from");
  const to = q.get("to");
  const pNames = propNames(s);
  const accNames = new Map(s.accounts.map((a) => [String(a.id), String(a.name)]));
  const txs = s.txs.filter((t) => {
    if (type && t.type !== type) return false;
    if (propertyId && t.propertyId !== propertyId) return false;
    if (from || to) {
      const dd = D(t.date as Date).getTime();
      if (from && dd < D(from).getTime()) return false;
      if (to && dd > D(to).getTime()) return false;
    }
    return true;
  }).sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  return {
    txs: txs.map((t) => ({
      id: t.id, propertyId: t.propertyId,
      propertyName: t.propertyId ? pNames.get(String(t.propertyId)) ?? null : null,
      accountId: t.accountId, accountName: t.accountId ? accNames.get(String(t.accountId)) ?? null : null,
      type: t.type, category: t.category, label: t.label, amount: t.amount,
      currency: t.currency, date: iso(t.date), refType: t.refType,
      refId: t.refId ?? null, notes: t.notes,
    })),
  };
}

function localDocs(s: Snapshot, q: URLSearchParams): unknown {
  const propertyId = q.get("propertyId");
  const scope = ownerPropIds(s);
  const pNames = propNames(s);
  const docs = s.docs.filter((d) => {
    if (!inOwnerScope(s, d.propertyId, scope)) return false;
    if (propertyId && d.propertyId !== propertyId) return false;
    return true;
  }).sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
  return {
    docs: docs.map((d) => ({
      id: d.id, propertyId: d.propertyId,
      propertyName: d.propertyId ? pNames.get(String(d.propertyId)) ?? null : null,
      name: d.name, category: d.category, fileName: d.fileName, mimeType: d.mimeType,
      size: d.size, hasFile: !!d.dataUrl, docDate: d.docDate, expiryDate: d.expiryDate,
      tags: d.tags, comment: d.comment, createdAt: d.createdAt,
    })),
  };
}

function localIncidents(s: Snapshot, q: URLSearchParams): unknown {
  const status = q.get("status");
  const propertyId = q.get("propertyId");
  const scope = ownerPropIds(s);
  const pNames = propNames(s);
  const incidents = s.incidents.filter((i) => {
    if (status && i.status !== status) return false;
    if (propertyId && i.propertyId !== propertyId) return false;
    return inOwnerScope(s, i.propertyId, scope);
  }).sort((a, b) => String(b.reportedAt ?? "").localeCompare(String(a.reportedAt ?? "")));
  return {
    incidents: incidents.map((i) => ({
      id: i.id, propertyId: i.propertyId,
      propertyName: i.propertyId ? pNames.get(String(i.propertyId)) ?? null : null,
      leaseId: i.leaseId,
      tenantName: i.leaseId ? tNamesOf(s, s.leases.find((l) => l.id === i.leaseId)?.tenantId) : null,
      title: i.title, description: i.description, severity: i.severity,
      status: i.status, reportedAt: iso(i.reportedAt),
      resolvedAt: i.resolvedAt ? iso(i.resolvedAt) : null,
      cost: i.cost, chargeId: i.chargeId, createdAt: iso(i.createdAt),
    })),
  };
}

function localSales(s: Snapshot): unknown {
  const scope = ownerPropIds(s);
  const pNames = propNames(s);
  const sales = s.sales
    .filter((x) => inOwnerScope(s, x.propertyId, scope))
    .sort((a, b) => String(b.saleDate ?? "").localeCompare(String(a.saleDate ?? "")));
  return {
    sales: sales.map((x) => {
      const m = s.metrics.metrics.get(String(x.propertyId));
      return {
        id: x.id, propertyId: x.propertyId,
        propertyName: pNames.get(String(x.propertyId)) ?? "—",
        buyerName: x.buyerName, buyerPhone: x.buyerPhone, buyerEmail: x.buyerEmail,
        listPrice: x.listPrice, listDate: x.listDate, salePrice: x.salePrice,
        saleDate: x.saleDate, fees: x.fees, paymentMode: x.paymentMode,
        status: x.status, notes: x.notes,
        capitalGain: m?.capitalGain ?? null,
        capitalGainPct: m?.capitalGainPct ?? null,
      };
    }),
  };
}

function localDashboard(s: Snapshot, q: URLSearchParams): unknown {
  const months = Math.min(24, Math.max(6, Number(q.get("months")) || 12));
  const now = new Date();
  const scope = ownerPropIds(s);
  const pNames = propNames(s);
  const tNames = tenantNames(s);

  let properties = s.properties;
  let charges = s.charges;
  let docs = s.docs.filter((d) => d.expiryDate);
  let leases = s.leases.filter((l) => l.status === "ACTIVE");
  let txs = s.txs.filter((t) => D(t.date as Date).getTime() >= now.getTime() - 400 * DAY);
  let dues = s.dues;
  let tenants = s.tenants;
  if (scope) {
    properties = properties.filter((p) => scope.has(String(p.id)));
    const inScope = (pid: unknown) => !!pid && scope.has(String(pid));
    charges = charges.filter((c) => inScope(c.propertyId));
    docs = docs.filter((d) => inScope(d.propertyId));
    leases = leases.filter((l) => inScope(l.propertyId));
    txs = txs.filter((t) => inScope(t.propertyId));
    dues = dues.filter((d) => inScope(d.propertyId) || inScope(s.leases.find((l) => l.id === d.leaseId)?.propertyId));
    tenants = tenants.filter((t) => leases.some((l) => l.tenantId === t.id));
  }

  // KPI
  let investedTotal = 0, portfolioValue = 0, occupancySum = 0, occupancyCount = 0, soldCount = 0;
  for (const p of properties) {
    const m = s.metrics.metrics.get(String(p.id))!;
    if (p.parentId) continue;
    investedTotal += m.costsTotal;
    portfolioValue += p.status === "SOLD" ? 0 : Number(p.currentValue ?? 0);
    if (p.status === "SOLD") soldCount++;
    if (m.occupancyRate != null) {
      occupancySum += m.occupancyRate * Math.max(1, m.unitCount);
      occupancyCount += Math.max(1, m.unitCount);
    }
  }
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const yearStart = new Date(now.getFullYear(), 0, 1);
  let rentsMonth = 0, chargesMonth = 0, rentsYear = 0, chargesYear = 0;
  for (const t of txs) {
    if (t.category === "LOYER") {
      if (D(t.date as Date) >= monthStart) rentsMonth += Number(t.amount);
      if (D(t.date as Date) >= yearStart) rentsYear += Number(t.amount);
    } else if (t.type === "OUT" && t.refType === "CHARGE") {
      if (D(t.date as Date) >= monthStart) chargesMonth += Number(t.amount);
      if (D(t.date as Date) >= yearStart) chargesYear += Number(t.amount);
    }
  }

  // Série mensuelle
  const series: Array<Record<string, unknown>> = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const next = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
    let rents = 0, otherIn = 0, out = 0;
    for (const t of txs) {
      const td = D(t.date as Date);
      if (td >= d && td < next) {
        if (t.type === "IN") {
          if (t.category === "LOYER") rents += Number(t.amount);
          else otherIn += Number(t.amount);
        } else out += Number(t.amount);
      }
    }
    series.push({
      month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      label: new Intl.DateTimeFormat("fr-FR", { month: "short", year: "2-digit" }).format(d),
      rents, otherIn, out, net: rents + otherIn - out,
    });
  }

  // Charges par catégorie (12 mois, payées)
  const chargesByCat = new Map<string, number>();
  for (const c of charges) {
    if (c.status !== "PAID") continue;
    if (D(c.date as Date) < new Date(now.getTime() - 365 * DAY)) continue;
    chargesByCat.set(String(c.category), (chargesByCat.get(String(c.category)) ?? 0) + Number(c.amount) * (Number(c.rate) || 1));
  }
  const CHARGE_CATEGORIES: Record<string, string> = {
    ELECTRICITY: "Électricité", WATER: "Eau", INTERNET: "Internet",
    MAINTENANCE: "Entretien", SECURITY: "Sécurité", TAXES: "Taxes",
    INSURANCE: "Assurance", MANAGEMENT: "Gestion", OTHER: "Autre",
  };
  const chargesByCategory = [...chargesByCat.entries()]
    .map(([category, amount]) => ({ category, label: CHARGE_CATEGORIES[category] ?? category, amount }))
    .sort((a, b) => b.amount - a.amount);

  // Classement biens
  const ranking = properties
    .filter((p) => !p.parentId && p.status !== "SOLD")
    .map((p) => {
      const m = s.metrics.metrics.get(String(p.id))!;
      return {
        id: p.id, name: p.name, type: p.type,
        net12m: m.rents12m - m.charges12m,
        netYield: m.netYield,
      };
    })
    .sort((a, b) => b.net12m - a.net12m);

  // Échéances
  const mapDue = (d: Row) => {
    const lease = s.leases.find((l) => l.id === d.leaseId);
    return {
      id: d.id, leaseId: d.leaseId, propertyId: d.propertyId,
      propertyName: d.propertyId ? pNames.get(String(d.propertyId)) ?? null
        : lease ? pNames.get(String(lease.propertyId)) ?? null : null,
      tenantId: d.tenantId, tenantName: d.tenantId ? tNames.get(String(d.tenantId)) ?? null
        : lease ? tNames.get(String(lease.tenantId)) ?? null : null,
      dueDate: iso(d.dueDate), amount: d.amount, paidAmount: d.paidAmount, status: effStatus(d),
    };
  };
  const in30 = new Date(now.getTime() + 30 * DAY);
  const upcomingDues = dues
    .filter((d) => d.status === "UPCOMING" && D(d.dueDate as Date) <= in30)
    .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
    .slice(0, 8).map(mapDue);
  const lateDues = dues
    .filter((d) => effStatus(d) === "LATE" || d.status === "PARTIAL")
    .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
    .map(mapDue);

  // Alertes
  const alerts: Array<Record<string, unknown>> = [];
  const in60 = new Date(now.getTime() + 60 * DAY);
  for (const doc of docs) {
    if (!doc.expiryDate) continue;
    const exp = D(doc.expiryDate as Date);
    if (exp < now) {
      alerts.push({
        id: `doc-${doc.id}`, kind: "DOC_EXPIRY", severity: "danger",
        title: "Document expiré", detail: `${doc.name} — ${pNames.get(String(doc.propertyId ?? "")) ?? "bien"}`,
        date: exp.toISOString(),
        link: doc.propertyId ? { view: "properties", id: doc.propertyId } : null,
      });
    } else if (exp <= in60) {
      alerts.push({
        id: `doc-${doc.id}`, kind: "DOC_EXPIRY", severity: "warning",
        title: "Document expirant bientôt", detail: `${doc.name} — ${pNames.get(String(doc.propertyId ?? "")) ?? "bien"}`,
        date: exp.toISOString(),
        link: doc.propertyId ? { view: "properties", id: doc.propertyId } : null,
      });
    }
  }
  const in90 = new Date(now.getTime() + 90 * DAY);
  for (const l of leases) {
    if (D(l.endDate as Date) <= in90) {
      alerts.push({
        id: `lease-${l.id}`, kind: "LEASE_END",
        severity: D(l.endDate as Date) < now ? "danger" : "warning",
        title: D(l.endDate as Date) < now ? "Bail arrivé à échéance" : "Fin de bail proche",
        detail: `${pNames.get(String(l.propertyId)) ?? "Bien"} — ${tNames.get(String(l.tenantId)) ?? "Locataire"}`,
        date: iso(l.endDate), link: { view: "leases" },
      });
    }
  }
  for (const c of charges.filter((c) => c.status === "TO_PAY")) {
    alerts.push({
      id: `charge-${c.id}`, kind: "CHARGE_TO_PAY", severity: "warning",
      title: "Charge à régler", detail: `${c.label} — ${pNames.get(String(c.propertyId ?? "")) ?? ""}`,
      date: iso(c.date), link: { view: "charges" },
    });
  }
  for (const d of lateDues.slice(0, 10)) {
    alerts.push({
      id: `due-${d.id}`, kind: "LATE_RENT", severity: "danger",
      title: (d as { status: string }).status === "PARTIAL" ? "Loyer partiellement payé" : "Loyer en retard",
      detail: `${d.tenantName ?? "Locataire"} — ${d.propertyName ?? "Bien"}`,
      date: d.dueDate, link: { view: "rents" },
    });
  }

  // Vacance
  const vacancy: Array<Record<string, unknown>> = [];
  for (const p of properties) {
    const m = s.metrics.metrics.get(String(p.id))!;
    if (p.parentId && !m._hasActiveLease && (p.purpose === "RENTAL" || p.targetRent)) {
      vacancy.push({
        id: p.id, name: p.name,
        targetRent: p.targetRent ?? null,
        vacantSince: (m._lastLeaseEnd ?? D(p.createdAt as string)).toISOString(),
      });
    }
  }

  const lateAmount = lateDues.reduce((acc, d) => acc + (Number(d.amount) - Number(d.paidAmount ?? 0)), 0);
  return {
    kpis: {
      investedTotal, portfolioValue, rentsMonth, rentsYear,
      chargesMonth, chargesYear,
      netResultMonth: rentsMonth - chargesMonth,
      netResultYear: rentsYear - chargesYear,
      occupancyRate: occupancyCount > 0 ? occupancySum / occupancyCount : null,
      lateAmount, lateCount: lateDues.length, soldCount,
    },
    series, chargesByCategory, ranking,
    upcomingDues, lateDues: lateDues.slice(0, 12),
    alerts: alerts
      .sort((a, b) => (a.date ? new Date(String(a.date)).getTime() : 0) - (b.date ? new Date(String(b.date)).getTime() : 0))
      .slice(0, 20),
    vacancy,
  };
}

function localAgenda(s: Snapshot, q: URLSearchParams): unknown {
  const days = Math.min(180, Math.max(1, parseInt(q.get("days") ?? "30", 10) || 30));
  const now = new Date();
  const horizon = new Date(now.getTime() + days * 86400000);
  const lateFloor = new Date(now.getTime() - 90 * 86400000);
  const scope = ownerPropIds(s);
  const pNames = propNames(s);
  const tNames = tenantNames(s);
  const events: Array<Record<string, unknown>> = [];

  for (const d of s.dues) {
    if (!["UPCOMING", "PARTIAL", "LATE"].includes(effStatus(d))) continue;
    const lease = s.leases.find((l) => l.id === d.leaseId);
    if (scope && !inOwnerScope(s, lease?.propertyId ?? d.propertyId, scope)) continue;
    const dd = D(d.dueDate as Date);
    if (dd > horizon) continue;
    const st = effStatus(d);
    if (st === "LATE") { if (dd < lateFloor) continue; }
    else if (dd < now) continue;
    events.push({
      id: d.id, kind: "RENT", date: dd.toISOString(),
      label: `Loyer ${tNames.get(String(d.tenantId ?? lease?.tenantId)) ?? "—"} — ${pNames.get(String(d.propertyId ?? lease?.propertyId)) ?? "—"}`,
      amount: Math.max(0, Number(d.amount) - Number(d.paidAmount ?? 0)),
      severity: st === "LATE" ? "URGENT" : undefined,
    });
  }
  const installments = s.saleInstallments as Row[];
  for (const i of installments) {
    if (i.status !== "PLANNED") continue;
    const sale = s.sales.find((x) => x.id === i.saleId);
    if (scope && !inOwnerScope(s, sale?.propertyId, scope)) continue;
    const dd = D(i.dueDate as Date);
    if (dd < now || dd > horizon) continue;
    events.push({
      id: i.id, kind: "SALE", date: dd.toISOString(),
      label: `Encaissement vente — ${sale ? pNames.get(String(sale.propertyId)) ?? "—" : "—"}`,
      amount: i.amount,
    });
  }
  for (const l of s.leases) {
    if (!["ACTIVE", "TO_RENEW", "DRAFT"].includes(String(l.status))) continue;
    if (scope && !inOwnerScope(s, l.propertyId, scope)) continue;
    const ed = D(l.endDate as Date);
    if (ed > horizon) continue;
    events.push({
      id: l.id, kind: "LEASE_END", date: ed.toISOString(),
      label: `Fin de bail ${tNames.get(String(l.tenantId)) ?? "—"} — ${pNames.get(String(l.propertyId)) ?? "—"}`,
    });
  }
  for (const i of s.incidents) {
    if (!["OPEN", "IN_PROGRESS"].includes(String(i.status))) continue;
    if (scope && !inOwnerScope(s, i.propertyId, scope)) continue;
    const rd = D(i.reportedAt as Date);
    if (rd > horizon) continue;
    events.push({ id: i.id, kind: "INCIDENT", date: rd.toISOString(), label: i.title, severity: i.severity });
  }
  for (const c of s.charges) {
    if (c.status !== "TO_PAY") continue;
    if (scope && !inOwnerScope(s, c.propertyId, scope)) continue;
    const cd = D(c.date as Date);
    if (cd > horizon) continue;
    events.push({
      id: c.id, kind: "CHARGE", date: cd.toISOString(),
      label: `Charge à payer — ${c.label}${c.propertyId && pNames.get(String(c.propertyId)) ? ` (${pNames.get(String(c.propertyId))})` : ""}`,
      amount: c.amount,
    });
  }
  for (const d of s.docs) {
    if (!d.expiryDate) continue;
    const dd = D(d.expiryDate as Date);
    if (dd < now || dd > horizon) continue;
    if (scope && !inOwnerScope(s, d.propertyId, scope)) continue;
    events.push({ id: d.id, kind: "DOC", date: dd.toISOString(), label: `Document expirant — ${d.name}` });
  }
  events.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return { events, days, generatedAt: now.toISOString() };
}

function localAlerts(s: Snapshot): unknown {
  const now = new Date();
  const in60 = new Date(now.getTime() + 60 * DAY);
  const in90 = new Date(now.getTime() + 90 * DAY);
  const scope = ownerPropIds(s);
  const pNames = propNames(s);
  const tNames = tenantNames(s);
  const alerts: Array<Record<string, unknown>> = [];
  for (const d of s.dues) {
    const st = effStatus(d);
    if (st !== "LATE" && d.status !== "PARTIAL") continue;
    const lease = s.leases.find((l) => l.id === d.leaseId);
    if (scope && !inOwnerScope(s, lease?.propertyId ?? d.propertyId, scope)) continue;
    alerts.push({
      id: `due-${d.id}`, kind: "LATE_RENT", severity: "danger",
      title: d.status === "PARTIAL" ? "Loyer partiellement payé" : "Loyer en retard",
      detail: `${tNames.get(String(d.tenantId ?? lease?.tenantId)) ?? "Locataire"} — ${pNames.get(String(d.propertyId ?? lease?.propertyId)) ?? "Bien"}`,
      date: iso(d.dueDate), link: { view: "rents" },
    });
  }
  for (const doc of s.docs) {
    if (!doc.expiryDate || D(doc.expiryDate as Date) > in60) continue;
    if (scope && !inOwnerScope(s, doc.propertyId, scope)) continue;
    alerts.push({
      id: `doc-${doc.id}`, kind: "DOC_EXPIRY",
      severity: D(doc.expiryDate as Date) < now ? "danger" : "warning",
      title: D(doc.expiryDate as Date) < now ? "Document expiré" : "Document expirant",
      detail: `${doc.name} — ${pNames.get(String(doc.propertyId ?? "")) ?? "bien"}`,
      date: iso(doc.expiryDate),
      link: doc.propertyId ? { view: "properties", id: doc.propertyId } : null,
    });
  }
  for (const l of s.leases) {
    if (l.status !== "ACTIVE" || D(l.endDate as Date) > in90) continue;
    if (scope && !inOwnerScope(s, l.propertyId, scope)) continue;
    alerts.push({
      id: `lease-${l.id}`, kind: "LEASE_END", severity: "warning",
      title: "Fin de bail proche",
      detail: `${pNames.get(String(l.propertyId)) ?? "Bien"} — ${tNames.get(String(l.tenantId)) ?? ""}`,
      date: iso(l.endDate), link: { view: "leases" },
    });
  }
  for (const c of s.charges) {
    if (c.status !== "TO_PAY") continue;
    if (scope && !inOwnerScope(s, c.propertyId, scope)) continue;
    alerts.push({
      id: `charge-${c.id}`, kind: "CHARGE_TO_PAY", severity: "warning",
      title: "Charge à régler", detail: `${c.label} — ${pNames.get(String(c.propertyId ?? "")) ?? ""}`,
      date: iso(c.date), link: { view: "charges" },
    });
  }
  alerts.sort((a, b) => {
    const ta = a.date ? new Date(String(a.date)).getTime() : 0;
    const tb = b.date ? new Date(String(b.date)).getTime() : 0;
    return ta - tb;
  });
  return { alerts, count: alerts.length };
}

const DUE_STATUS_FR: Record<string, string> = {
  UPCOMING: "à venir", LATE: "en retard",
  PARTIAL: "partiellement payée", PAID: "payée",
};

function localSearch(s: Snapshot, q: URLSearchParams): unknown {
  const query = (q.get("q") ?? "").trim().toLowerCase();
  if (query.length < 2) return { hits: [] };
  const scope = ownerPropIds(s);
  const pNames = propNames(s);
  const tNames = tenantNames(s);
  const PER_KIND_LIMIT = 8;
  const hits: Array<Record<string, unknown>> = [];
  const push = (h: Record<string, unknown>) => hits.push(h);

  for (const p of s.properties) {
    if (scope && !scope.has(String(p.id))) continue;
    if (
      String(p.name ?? "").toLowerCase().includes(query) ||
      String(p.reference ?? "").toLowerCase().includes(query) ||
      String(p.city ?? "").toLowerCase().includes(query) ||
      String(p.address ?? "").toLowerCase().includes(query)
    ) {
      push({
        kind: "property", id: p.id, title: p.name,
        subtitle: [p.city, p.type].filter(Boolean).join(" · "),
        view: "properties", refId: p.id,
      });
    }
  }
  for (const t of s.tenants) {
    if (String(t.name ?? "").toLowerCase().includes(query) || String(t.phone ?? "").includes(query)) {
      push({ kind: "tenant", id: t.id, title: t.name, subtitle: "Locataire", view: "tenants", refId: t.id });
    }
  }
  for (const o of s.owners) {
    if (
      String(o.name ?? "").toLowerCase().includes(query) ||
      String(o.phone ?? "").includes(query) ||
      String(o.email ?? "").toLowerCase().includes(query)
    ) {
      push({ kind: "owner", id: o.id, title: o.name, subtitle: "Propriétaire", view: "properties", refId: o.id });
    }
  }
  for (const inv of s.invoices) {
    if (String(inv.number ?? "").toLowerCase().includes(query) || String(inv.clientName ?? "").toLowerCase().includes(query)) {
      push({
        kind: "invoice", id: inv.id, title: inv.number,
        subtitle: `${inv.clientName ?? ""} · ${Number(inv.total).toLocaleString("fr-FR")} GNF`,
        view: "invoices", refId: inv.id,
      });
    }
  }
  for (const l of s.leases) {
    if (
      (tNames.get(String(l.tenantId)) ?? "").toLowerCase().includes(query) ||
      (pNames.get(String(l.propertyId)) ?? "").toLowerCase().includes(query)
    ) {
      push({
        kind: "lease", id: l.id,
        title: `Bail — ${pNames.get(String(l.propertyId)) ?? "bien"}`,
        subtitle: tNames.get(String(l.tenantId)) ?? null,
        view: "leases", refId: l.id,
      });
    }
  }
  for (const d of s.dues) {
    const lease = s.leases.find((l) => l.id === d.leaseId);
    const tn = tNames.get(String(d.tenantId ?? lease?.tenantId)) ?? "";
    const pn = pNames.get(String(d.propertyId ?? lease?.propertyId)) ?? "";
    if (tn.toLowerCase().includes(query) || pn.toLowerCase().includes(query)) {
      push({
        kind: "due", id: d.id,
        title: `Échéance — ${tn || "locataire"} · ${pn || "bien"} · ${Number(d.amount).toLocaleString("fr-FR")} GNF`,
        subtitle: `${D(d.dueDate as Date).toLocaleDateString("fr-FR")} · ${DUE_STATUS_FR[effStatus(d)] ?? effStatus(d)}`,
        view: "rents", refId: d.id,
      });
    }
  }
  for (const doc of s.docs) {
    if (
      String(doc.name ?? "").toLowerCase().includes(query) ||
      String(doc.tags ?? "").toLowerCase().includes(query) ||
      String(doc.comment ?? "").toLowerCase().includes(query)
    ) {
      push({
        kind: "doc", id: doc.id, title: doc.name,
        subtitle: `Document${doc.category !== "OTHER" ? ` · ${doc.category}` : ""}`,
        view: "documents", refId: doc.id,
      });
    }
  }
  for (const sale of s.sales) {
    if (scope && !scope.has(String(sale.propertyId))) continue;
    if (
      (pNames.get(String(sale.propertyId)) ?? "").toLowerCase().includes(query) ||
      String(sale.buyerName ?? "").toLowerCase().includes(query)
    ) {
      push({
        kind: "sale", id: sale.id,
        title: `Vente — ${pNames.get(String(sale.propertyId)) ?? "bien"}`,
        subtitle: `${sale.buyerName} · ${Number(sale.salePrice).toLocaleString("fr-FR")} GNF`,
        view: "sales", refId: sale.id,
      });
    }
  }
  const counts = new Map<string, number>();
  const limited = hits.filter((h) => {
    const c = counts.get(String(h.kind)) ?? 0;
    if (c >= PER_KIND_LIMIT) return false;
    counts.set(String(h.kind), c + 1);
    return true;
  });
  return { hits: limited.slice(0, 24) };
}

// Réexport pour monthLabelFr utilisé par mutations (quittances)
export { monthLabelFr };
