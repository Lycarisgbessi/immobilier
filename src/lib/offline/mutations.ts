// ————— Moteur d'écritures local (offline-first) —————
// Réduit les mêmes opérations que les routes serveur, sur la base IndexedDB :
//   1. validation minimale identique (énumérations, montants, références) ;
//   2. réducteur métier : états finaux des lignes (allocation de loyers,
//      trésorerie invariant solde = Σ mouvements, numérotation, échéanciers) ;
//   3. écriture locale confirmée + journalisation (changeLog) ;
//   4. sync poussée en différé — le serveur applique les états finaux en LWW.
//
// Hors périmètre v1 (renvoie 501 → le client tente le réseau) :
// auth/JWT, inscription SaaS, utilisateurs, mot de passe, licences, photos,
// identité d'agence (PUT /api/settings). Ces routes exigent le serveur par
// conception (hachage, privilèges, secrets).
import { tables, applyLocalWrite, type ChangeLogEntry } from "./db";
import { invalidateSnapshot, LocalError, monthLabelFr } from "./local-api";
import { scheduleSync } from "./sync";
import { D } from "@/lib/calc";
import { isSafeDocumentDataUrl, parseFlexibleDate } from "@/lib/validate";
import {
  PAYMENT_METHODS, LEASE_STATUS, INVOICE_STATUS, ACCOUNT_TYPES,
} from "@/lib/constants";

/** Statuts de charge (le serveur les définit localement dans sa route). */
const CHARGE_STATUS = ["TO_PAY", "PAID"] as const;

type Row = Record<string, unknown>;

function rid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `off-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function agencyRow(): Promise<Row> {
  const a = ((await tables.meta.get("agencyRow"))?.value as Row) ?? null;
  if (!a?.id) throw new LocalError("Aucune agence locale — connectez-vous en ligne une première fois.", 401);
  return a;
}

async function staffUser(): Promise<Row> {
  const u = ((await tables.meta.get("sessionUser"))?.value as Row) ?? null;
  if (!u) throw new LocalError("Session absente — reconnectez-vous.", 401);
  if (!u.isStaff && u.role !== "SUPERADMIN") throw new LocalError("Action réservée au personnel", 403);
  return u;
}

/** Écriture locale confirmée + invalidation du cache lectures + sync différée. */
async function write(table: string, entityId: string, op: "create" | "update" | "delete", data: Row | null): Promise<void> {
  const agency = await agencyRow();
  await applyLocalWrite(table, entityId, op, data, String(agency.id));
  invalidateSnapshot();
  scheduleSync();
}

/** Journalise le compteur de numérotation (pseudo-table « agency ») — poussé au serveur (monotone). */
async function bumpInvoiceCounter(): Promise<number> {
  const agency = await agencyRow();
  const next = Number(agency.invoiceCounter ?? 0) + 1;
  agency.invoiceCounter = next;
  await tables.meta.put({ key: "agencyRow", value: agency });
  await tables.changeLog.add({
    table: "agency", entityId: String(agency.id), op: "update",
    data: { invoiceCounter: next }, at: new Date().toISOString(), synced: 0,
  } as ChangeLogEntry);
  scheduleSync();
  return next;
}

/** Numérotation identique au serveur (lib/invoice.ts) : PREFIX-année-0001. */
async function nextDocNumber(type: string): Promise<string> {
  const agency = await agencyRow();
  const counter = await bumpInvoiceCounter();
  const prefix =
    type === "RECEIPT" ? String(agency.receiptPrefix ?? "REC")
      : type === "CREDIT" ? "AV"
        : String(agency.invoicePrefix ?? "FAC");
  return `${prefix}-${new Date().getFullYear()}-${String(counter).padStart(4, "0")}`;
}

// ───── Trésorerie locale — invariant solde = Σ mouvements ─────
async function getAccount(accountId: string | null | undefined): Promise<Row | null> {
  if (!accountId) return null;
  const a = (await tables.accounts.get(String(accountId))) as Row | undefined;
  if (!a || a.deletedAt) return null;
  return a;
}

async function createTxLocal(input: {
  propertyId?: string | null; accountId?: string | null;
  type: "IN" | "OUT"; category?: string; label: string; amount: number;
  currency?: string; date: Date; refType?: string; refId?: string | null; notes?: string | null;
}): Promise<Row> {
  const agency = await agencyRow();
  // Compte validé DANS l'agence (jamais de compte cross-agence) — 404 sinon
  let accountId: string | null = null;
  if (input.accountId) {
    const acc = (await tables.accounts.get(String(input.accountId))) as Row | undefined;
    if (!acc || acc.deletedAt || acc.agencyId !== agency.id) {
      throw new LocalError("Compte introuvable dans cette agence", 404);
    }
    accountId = acc.id as string;
  }
  const now = new Date().toISOString();
  const row: Row = {
    id: rid(), agencyId: agency.id,
    propertyId: input.propertyId ?? null,
    accountId,
    type: input.type, category: input.category || "OTHER",
    label: input.label, amount: input.amount,
    currency: input.currency || "GNF",
    date: input.date.toISOString(),
    refType: input.refType || "OTHER", refId: input.refId ?? null,
    notes: input.notes ?? null,
    createdAt: now, updatedAt: now, deletedAt: null,
  };
  await write("txs", row.id as string, "create", row);
  if (accountId) {
    const acc = (await tables.accounts.get(accountId)) as Row;
    const signed = input.type === "IN" ? input.amount : -input.amount;
    acc.balance = Number(acc.balance ?? 0) + signed;
    await write("accounts", accountId, "update", acc);
  }
  return row;
}

/** Supprime un mouvement en restaurant le solde du compte. */
async function deleteTxLocal(id: string): Promise<void> {
  const row = (await tables.txs.get(id)) as Row | undefined;
  if (!row || row.deletedAt) throw new LocalError("Mouvement introuvable", 404);
  await write("txs", id, "delete", null);
  if (row.accountId) {
    const acc = (await tables.accounts.get(String(row.accountId))) as Row | undefined;
    if (acc) {
      const delta = row.type === "IN" ? -Number(row.amount) : Number(row.amount);
      acc.balance = Number(acc.balance ?? 0) + delta;
      await write("accounts", String(row.accountId), "update", acc);
    }
  }
}

function requireAmount(v: unknown, label: string): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new LocalError(`${label} invalide`, 400);
  return n;
}

function optStr(v: unknown, max: number): string | null {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

async function alive<T extends Row>(table: string, id: string): Promise<T> {
  const row = (await (tables[table] as { get(k: string): Promise<T | undefined> }).get(id)) as T | undefined;
  if (!row || row.deletedAt) throw new LocalError("Introuvable", 404);
  return row;
}

// ───── Routeur d'écritures local ─────
// Retourne null si la route n'est PAS émulée (→ le client retente en ligne).
export async function localMutate(method: string, route: string, body: unknown): Promise<unknown | null> {
  const url = new URL(route, "http://local");
  const p = url.pathname;
  const q = url.searchParams;
  const seg = p.split("/").filter(Boolean);

  // Routes serveur-obligatoires : signalées par null (pas une erreur —
  // le transport retentera en ligne, et hors ligne affichera le bon message).
  if (
    p.startsWith("/api/auth/") || p.startsWith("/api/users") ||
    p.startsWith("/api/saas/") || p.startsWith("/api/password-resets") ||
    p.startsWith("/api/app/") || p.startsWith("/api/ai/") ||
    (p === "/api/settings" && method === "PUT") ||
    p.includes("/photos")
  ) {
    return null;
  }

  // ————— Trésorerie —————
  if (p === "/api/tx" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const type = String(b.type ?? "");
    if (!["IN", "OUT"].includes(type)) throw new LocalError("Type de mouvement invalide");
    const label = optStr(b.label, 200);
    if (!label) throw new LocalError("Libellé requis");
    const amount = requireAmount(b.amount, "Montant");
    const currency = String(b.currency || "GNF");
    let rate = 1;
    if (currency !== "GNF") {
      const agencyId = (await agencyRow()).id as string;
      const allFx = ((await tables.fxRates.toArray()) as Row[]).filter(
        (f) => f.agencyId === agencyId && !f.deletedAt && f.code === currency
      );
      rate = allFx[0] ? Number(allFx[0].rate) || 1 : 1;
    }
    const created = await createTxLocal({
      propertyId: b.propertyId ? String(b.propertyId) : null,
      accountId: b.accountId ? String(b.accountId) : null,
      type: type as "IN" | "OUT",
      category: optStr(b.category, 60) || "OTHER",
      label, amount: amount * rate, currency: "GNF",
      date: parseFlexibleDate(b.date) ?? new Date(),
      refType: optStr(b.refType, 30) || "OTHER",
      notes: optStr(b.notes, 500),
    });
    return { id: created.id };
  }

  if (seg[0] === "api" && seg[1] === "tx" && seg[2] && method === "DELETE") {
    await staffUser();
    const row = (await tables.txs.get(seg[2])) as Row | undefined;
    if (!row || row.deletedAt) throw new LocalError("Mouvement introuvable", 404);
    if (row.refType === "OPENING") {
      throw new LocalError("Le solde d'ouverture se gère depuis les comptes (paramétrage).", 409);
    }
    await deleteTxLocal(seg[2]);
    return { ok: true };
  }

  // ————— Encaissement de loyers (allocation oldest-first + quittance + Tx) —————
  if (p === "/api/payments" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const amount = requireAmount(b.amount, "Montant");
    const method_ = b.method ? String(b.method) : "CASH";
    if (!(method_ in PAYMENT_METHODS)) throw new LocalError("Mode de paiement invalide");
    const invoiceType = b.invoiceType ? String(b.invoiceType) : "RECEIPT";
    if (!["RECEIPT", "INVOICE", "CHARGES"].includes(invoiceType)) {
      throw new LocalError("Type de document invalide");
    }
    if (String(b.currency || "GNF") !== "GNF") {
      throw new LocalError("Seule la devise GNF est prise en charge pour les encaissements");
    }
    const date = parseFlexibleDate(b.date) ?? new Date();
    const agency = await agencyRow();

    const requestedIds: string[] = Array.isArray(b.dueIds) && (b.dueIds as unknown[]).length
      ? (b.dueIds as unknown[]).map(String)
      : b.dueId ? [String(b.dueId)] : [];

    let leaseId: string | null = null;
    let propertyId: string | null = b.propertyId ? String(b.propertyId) : null;
    let tenantId: string | null = b.tenantId ? String(b.tenantId) : null;
    let periodLabel: string | null = null;
    let firstDueId: string | null = null;
    let clientName = optStr((b as Row).clientName, 200);
    let clientInfo = optStr((b as Row).clientInfo, 300);
    const lines: Array<{ label: string; amount: number }> = [];
    const allocations: Array<{ dueId: string; amount: number; status: string }> = [];

    if (requestedIds.length) {
      const dues = (await tables.dues.bulkGet(requestedIds)) as Row[];
      const alive_ = dues.filter((d) => d && !d.deletedAt && d.agencyId === agency.id);
      if (alive_.length !== requestedIds.length) throw new LocalError("Échéance introuvable", 404);
      alive_.sort((x, y) => String(x.dueDate).localeCompare(String(y.dueDate)));
      const first = alive_[0];
      firstDueId = String(first.id);
      leaseId = first.leaseId ? String(first.leaseId) : null;
      const lease = leaseId ? ((await tables.leases.get(leaseId)) as Row | undefined) ?? null : null;
      propertyId = (first.propertyId ? String(first.propertyId) : null) ?? (lease ? String(lease.propertyId) : null) ?? propertyId;
      tenantId = (first.tenantId ? String(first.tenantId) : null) ?? (lease ? String(lease.tenantId) : null) ?? tenantId;
      periodLabel = monthLabelFr(D(first.dueDate as string));
      const tenant = tenantId ? ((await tables.tenants.get(tenantId)) as Row | undefined) ?? null : null;
      if (tenantId && !clientName) {
        clientName = tenant ? String(tenant.name ?? "") || null : null;
        clientInfo = clientInfo ?? (tenant ? (tenant.phone as string | null) ?? (tenant.email as string | null) : null);
      }
      const spans = new Set(alive_.map((d) => d.propertyId ?? lease?.propertyId)).size > 1;
      let remaining = amount;
      for (const due of alive_) {
        if (remaining <= 0) break;
        const dueRemaining = Math.max(0, Number(due.amount) - Number(due.paidAmount ?? 0));
        if (dueRemaining <= 0) continue;
        const part = Math.min(remaining, dueRemaining);
        remaining -= part;
        const newPaid = Number(due.paidAmount ?? 0) + part;
        const status = newPaid >= Number(due.amount) ? "PAID" : "PARTIAL";
        due.paidAmount = newPaid;
        due.status = status;
        await write("dues", String(due.id), "update", due);
        allocations.push({ dueId: String(due.id), amount: part, status });
        const duePropId = (due.propertyId ? String(due.propertyId) : null) ?? (due.leaseId ? String(((await tables.leases.get(String(due.leaseId))) as Row | undefined)?.propertyId ?? "") : "");
        const propName = duePropId
          ? String(((await tables.properties.get(duePropId)) as Row | undefined)?.name ?? "") : "";
        lines.push({
          label: `Loyer — ${monthLabelFr(D(due.dueDate as string))}${spans && propName ? ` — ${propName}` : ""}`,
          amount: part,
        });
      }
      if (remaining > 0) lines.push({ label: "Avance sur loyers futurs", amount: remaining });
      if (lines.length === 0) lines.push({ label: "Avance sur loyers futurs", amount });
    } else if (b.leaseId) {
      const lease = (await tables.leases.get(String(b.leaseId))) as Row | undefined;
      if (!lease || lease.deletedAt) throw new LocalError("Bail introuvable", 404);
      leaseId = String(lease.id);
      propertyId = String(lease.propertyId);
      tenantId = String(lease.tenantId);
      const tenant = (await tables.tenants.get(tenantId)) as Row | undefined;
      if (tenant && !clientName) {
        clientName = String(tenant.name ?? "") || null;
        clientInfo = clientInfo ?? (tenant.phone as string | null) ?? (tenant.email as string | null);
      }
      lines.push({ label: optStr(b.label, 200) ?? "Loyer", amount });
    } else {
      if (b.propertyId) {
        const prop = (await tables.properties.get(String(b.propertyId))) as Row | undefined;
        if (!prop || prop.deletedAt) throw new LocalError("Bien introuvable", 404);
        propertyId = String(prop.id);
      }
      lines.push({ label: optStr(b.label, 200) ?? "Encaissement", amount });
    }

    const now = new Date().toISOString();
    const paymentId = rid();
    const payment: Row = {
      id: paymentId, agencyId: agency.id, leaseId, dueId: firstDueId,
      propertyId, tenantId, amount, currency: "GNF", method: method_,
      reference: optStr(b.reference, 120), date: date.toISOString(),
      notes: optStr(b.notes, 500),
      createdAt: now, updatedAt: now, deletedAt: null,
    };
    await write("payments", paymentId, "create", payment);

    // Quittance / facture — numérotation + taxes paramétrées
    const number = await nextDocNumber(invoiceType);
    const taxScope = invoiceType === "CHARGES" ? ["CHARGES", "ALL"] : ["RENT", "ALL"];
    const taxes = ((await tables.taxes.toArray()) as Row[]).filter(
      (t) => t.agencyId === agency.id && !t.deletedAt && t.active && taxScope.includes(String(t.appliesTo))
    );
    const taxLines = taxes.map((t) => ({
      name: t.name, rate: t.rate, amount: Math.round((amount * Number(t.rate)) / 100),
    }));
    const total = amount + taxLines.reduce((s, t) => s + t.amount, 0);
    const invoiceId = rid();
    const invoice: Row = {
      id: invoiceId, agencyId: agency.id, number, type: invoiceType,
      leaseId, tenantId, propertyId, paymentId, date: date.toISOString(),
      periodLabel, status: "PAID", subtotal: amount,
      taxesJson: JSON.stringify(taxLines), total, currency: "GNF",
      clientName, clientInfo,
      notes: optStr(b.invoiceNotes, 1000) ?? "Document à transmettre au locataire par l'agence.",
      linesJson: JSON.stringify(lines),
      createdAt: now, updatedAt: now, deletedAt: null,
    };
    await write("invoices", invoiceId, "create", invoice);
    payment.invoiceId = invoiceId;
    await write("payments", paymentId, "update", payment);

    // Mouvement IN + solde du compte — invariant trésorerie
    await createTxLocal({
      propertyId, accountId: b.accountId ? String(b.accountId) : null,
      type: "IN", category: "LOYER",
      label: lines[0]?.label ?? "Encaissement",
      amount, currency: "GNF", date,
      refType: "RENT", refId: paymentId,
    });

    return { id: paymentId, paymentId, invoiceId, invoiceNumber: number, allocations };
  }

  // ————— Baux —————
  if (p === "/api/leases" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const agency = await agencyRow();
    const propertyId = String(b.propertyId ?? "");
    const tenantId = String(b.tenantId ?? "");
    const startDate = parseFlexibleDate(b.startDate);
    const endDate = parseFlexibleDate(b.endDate);
    if (!propertyId || !tenantId || !startDate || !endDate) {
      throw new LocalError("Bien, locataire, dates de début et de fin sont requis");
    }
    const prop = (await tables.properties.get(propertyId)) as Row | undefined;
    if (!prop || prop.deletedAt || prop.agencyId !== agency.id) throw new LocalError("Bien introuvable", 404);
    const tenant = (await tables.tenants.get(tenantId)) as Row | undefined;
    if (!tenant || tenant.deletedAt) throw new LocalError("Locataire introuvable", 404);
    const leaseStatus = b.status && String(b.status) in LEASE_STATUS ? String(b.status) : "ACTIVE";
    if (leaseStatus === "ACTIVE") {
      const existingActive = ((await tables.leases.toArray()) as Row[]).find(
        (l) => l.agencyId === agency.id && !l.deletedAt && l.propertyId === propertyId && l.status === "ACTIVE"
      );
      if (existingActive) {
        throw new LocalError("Ce bien a déjà un bail actif — résiliez-le ou choisissez une autre unité.", 409);
      }
    }
    const rentAmount = requireAmount(b.rentAmount, "Loyer");
    const frequency = ["MONTHLY", "QUARTERLY", "YEARLY"].includes(String(b.frequency)) ? String(b.frequency) : "MONTHLY";
    const dueDay = Math.min(28, Math.max(1, Number(b.dueDay) || 1));
    const now = new Date().toISOString();
    const leaseId = rid();
    const lease: Row = {
      id: leaseId, agencyId: agency.id, propertyId, tenantId,
      startDate: startDate.toISOString(), endDate: endDate.toISOString(),
      renewal: ["TACIT", "FIXED"].includes(String(b.renewal)) ? String(b.renewal) : "TACIT",
      rentAmount, chargesAmount: Number(b.chargesAmount) || 0,
      currency: String(b.currency || "GNF"), frequency, dueDay,
      deposit: Number(b.deposit) || 0, advance: Number(b.advance) || 0,
      chargesIncluded: !!b.chargesIncluded,
      clauses: optStr(b.clauses, 5000), status: leaseStatus,
      notes: optStr(b.notes, 1000),
      createdAt: now, updatedAt: now, deletedAt: null,
    };
    await write("leases", leaseId, "create", lease);

    if (leaseStatus === "ACTIVE") {
      prop.status = "RENTED";
      await write("properties", propertyId, "update", prop);
    }

    // Génération de l'échéancier (identique au serveur, borné, anti-doublon)
    const step = frequency === "QUARTERLY" ? 3 : frequency === "YEARLY" ? 12 : 1;
    const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), dueDay);
    if (cursor < startDate) cursor.setMonth(cursor.getMonth() + step);
    const nowD = new Date();
    let duesCreated = 0;
    const seen = new Set<string>();
    let guard = 0;
    while (cursor <= endDate && guard < 240) {
      const key = cursor.toDateString();
      if (!seen.has(key)) {
        seen.add(key);
        const isPast = cursor < nowD;
        const due: Row = {
          id: rid(), agencyId: agency.id, leaseId, propertyId, tenantId,
          dueDate: new Date(cursor).toISOString(), amount: rentAmount,
          paidAmount: 0, status: isPast ? "LATE" : "UPCOMING",
          createdAt: now, updatedAt: now, deletedAt: null,
        };
        await write("dues", due.id as string, "create", due);
        duesCreated++;
      }
      cursor.setMonth(cursor.getMonth() + step);
      guard++;
    }

    await refreshParentStatus(propertyId);
    return { id: leaseId, duesCreated };
  }

  if (seg[0] === "api" && seg[1] === "leases" && seg[2] && method === "PATCH") {
    await staffUser();
    const b = body as Row;
    const lease = await alive<Row>("leases", seg[2]);

    if (b.action === "return_deposit") {
      const deposit = Number(lease.deposit ?? 0);
      if (deposit <= 0) throw new LocalError("Ce bail n'a pas de caution enregistrée");
      if (lease.depositReturnedAt) throw new LocalError("La caution a déjà été restituée", 409);
      // Premier compte CASH sinon premier compte (espèces par défaut)
      const agency = await agencyRow();
      const accounts = ((await tables.accounts.toArray()) as Row[])
        .filter((a) => a.agencyId === agency.id && !a.deletedAt)
        .sort((x, y) => String(x.name).localeCompare(String(y.name)));
      const account = accounts.find((a) => a.type === "CASH") ?? accounts[0] ?? null;
      const tenant = lease.tenantId ? ((await tables.tenants.get(String(lease.tenantId))) as Row | undefined) ?? null : null;
      const nowD = new Date();
      const txRow = await createTxLocal({
        propertyId: String(lease.propertyId), accountId: account ? String(account.id) : null,
        type: "OUT", category: "AUTRE",
        label: `Restitution de caution — ${tenant ? String(tenant.name ?? "locataire") : "locataire"}`,
        amount: deposit, currency: String(lease.currency || "GNF"), date: nowD,
        refType: "OTHER", refId: String(lease.id),
        notes: `Restitution de la caution du bail ${lease.id}`,
      });
      lease.depositReturnedAt = nowD.toISOString();
      await write("leases", String(lease.id), "update", lease);
      return { ok: true, depositReturnedAt: lease.depositReturnedAt, txId: txRow.id };
    }

    const data: Row = {};
    if (b.status) {
      const status = String(b.status);
      if (!(status in LEASE_STATUS)) throw new LocalError("Valeur invalide pour « Statut »");
      data.status = status;
    }
    if (b.clauses !== undefined) data.clauses = optStr(b.clauses, 5000);
    if (b.notes !== undefined) data.notes = optStr(b.notes, 1000);
    if (Object.keys(data).length === 0) return { ok: true };

    if (data.status) lease.status = data.status;
    if ("clauses" in data) lease.clauses = data.clauses;
    if ("notes" in data) lease.notes = data.notes;
    await write("leases", String(lease.id), "update", lease);

    if (data.status === "TERMINATED" || data.status === "ENDED") {
      // Bien libéré si aucun autre bail actif ; échéances futures annulées
      const agency = await agencyRow();
      const otherActive = ((await tables.leases.toArray()) as Row[]).filter(
        (l) => l.agencyId === agency.id && !l.deletedAt && l.propertyId === lease.propertyId
          && l.status === "ACTIVE" && l.id !== lease.id
      ).length;
      if (otherActive === 0) {
        const prop = (await tables.properties.get(String(lease.propertyId))) as Row | undefined;
        if (prop && !prop.deletedAt) {
          prop.status = "AVAILABLE";
          await write("properties", String(prop.id), "update", prop);
        }
      }
      const dues = ((await tables.dues.toArray()) as Row[]).filter(
        (d) => d.leaseId === lease.id && d.status === "UPCOMING" && !d.deletedAt
      );
      for (const d of dues) await write("dues", String(d.id), "delete", null);
      await refreshParentStatus(String(lease.propertyId));
    }
    return { ok: true };
  }

  // ————— Biens —————
  if (p === "/api/properties" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const agency = await agencyRow();
    const name = optStr(b.name, 200);
    if (!name) throw new LocalError("Le nom du bien est requis");
    // Quota SaaS (serveur = source de vérité ; on refuse tôt pour éviter un push rejeté)
    const roots = ((await tables.properties.toArray()) as Row[]).filter(
      (x) => x.agencyId === agency.id && !x.deletedAt && !x.parentId
    );
    if (Number(agency.maxProperties ?? Infinity) > 0 && roots.length >= Number(agency.maxProperties)) {
      throw new LocalError(
        `Limite du plan atteinte (${agency.maxProperties} biens) — passez au plan PRO pour continuer.`,
        403
      );
    }
    const now = new Date().toISOString();
    const id = rid();
    const row: Row = {
      id, agencyId: agency.id, parentId: b.parentId ? String(b.parentId) : null,
      name, reference: optStr(b.reference, 60),
      type: String(b.type || "APARTMENT"), customType: optStr(b.customType, 60),
      address: optStr(b.address, 300), city: optStr(b.city, 100),
      areaSqm: b.areaSqm != null && Number(b.areaSqm) > 0 ? Number(b.areaSqm) : null,
      rooms: b.rooms != null && Number(b.rooms) > 0 ? Number(b.rooms) : null,
      level: b.level != null && Number.isFinite(Number(b.level)) ? Number(b.level) : null,
      description: optStr(b.description, 2000),
      photoUrl: typeof b.photoUrl === "string" && b.photoUrl ? b.photoUrl.slice(0, 2_000_000) : null,
      purpose: b.purpose ? String(b.purpose) : null,
      status: b.status ? String(b.status) : "AVAILABLE",
      acquisitionMode: b.acquisitionMode ? String(b.acquisitionMode) : null,
      targetRent: b.targetRent != null && Number(b.targetRent) > 0 ? Number(b.targetRent) : null,
      currentValue: b.currentValue != null && Number(b.currentValue) > 0 ? Number(b.currentValue) : null,
      gpsLat: b.gpsLat != null ? Number(b.gpsLat) : null,
      gpsLng: b.gpsLng != null ? Number(b.gpsLng) : null,
      ownerId: b.ownerId ? String(b.ownerId) : null,
      createdAt: now, updatedAt: now, deletedAt: null,
    };
    await write("properties", id, "create", row);
    return { id };
  }

  if (seg[0] === "api" && seg[1] === "properties" && seg[2] && method === "PATCH") {
    await staffUser();
    const b = body as Row;
    const row = await alive<Row>("properties", seg[2]);
    const editable: Array<[string, (v: unknown) => unknown]> = [
      ["name", (v) => optStr(v, 200)], ["reference", (v) => optStr(v, 60)],
      ["type", (v) => String(v)], ["customType", (v) => optStr(v, 60)],
      ["address", (v) => optStr(v, 300)], ["city", (v) => optStr(v, 100)],
      ["description", (v) => optStr(v, 2000)],
      ["purpose", (v) => (v ? String(v) : null)], ["status", (v) => String(v)],
      ["acquisitionMode", (v) => (v ? String(v) : null)],
      ["ownerId", (v) => (v ? String(v) : null)],
      ["photoUrl", (v) => (typeof v === "string" && v ? v.slice(0, 2_000_000) : null)],
    ];
    for (const [k, conv] of editable) {
      if (b[k] !== undefined) row[k] = conv(b[k]);
    }
    for (const k of ["areaSqm", "rooms", "targetRent", "currentValue"]) {
      if (b[k] !== undefined) row[k] = b[k] != null && Number(b[k]) > 0 ? Number(b[k]) : null;
    }
    if (b.level !== undefined) row.level = b.level != null && Number.isFinite(Number(b.level)) ? Number(b.level) : null;
    await write("properties", String(row.id), "update", row);
    return { ok: true };
  }

  if (seg[0] === "api" && seg[1] === "properties" && seg[2] && method === "DELETE") {
    await staffUser();
    const agency = await agencyRow();
    const row = await alive<Row>("properties", seg[2]);
    const children = ((await tables.properties.toArray()) as Row[]).filter(
      (c) => c.parentId === row.id && !c.deletedAt
    );
    if (children.length > 0) {
      throw new LocalError("Supprimez d'abord les unités de ce bien.", 409);
    }
    // Cascade identique au serveur : factures → paiements → échéances → baux →
    // mouvements (soldes restaurés) → échéanciers vente → vente → incidents →
    // charges → coûts → documents → bien.
    const leases = ((await tables.leases.toArray()) as Row[]).filter(
      (l) => l.propertyId === row.id && !l.deletedAt
    );
    const leaseIds = new Set(leases.map((l) => String(l.id)));
    const inProp = (r: Row) => r.propertyId === row.id;
    const inLeases = (r: Row) => r.leaseId != null && leaseIds.has(String(r.leaseId));
    for (const inv of ((await tables.invoices.toArray()) as Row[]).filter(inProp)) await write("invoices", String(inv.id), "delete", null);
    for (const pay of ((await tables.payments.toArray()) as Row[]).filter((r) => inLeases(r) || inProp(r))) await write("payments", String(pay.id), "delete", null);
    for (const d of ((await tables.dues.toArray()) as Row[]).filter(inLeases)) await write("dues", String(d.id), "delete", null);
    for (const l of leases) await write("leases", String(l.id), "delete", null);
    // Mouvements du bien : soldes restaurés avant suppression
    const txs = ((await tables.txs.toArray()) as Row[]).filter((t) => inProp(t) && !t.deletedAt);
    for (const t of txs) await deleteTxLocal(String(t.id));
    const sales = ((await tables.sales.toArray()) as Row[]).filter(inProp);
    for (const sale of sales) {
      for (const inst of ((await tables.saleInstallments.toArray()) as Row[]).filter((i) => i.saleId === sale.id && !i.deletedAt)) {
        await write("saleInstallments", String(inst.id), "delete", null);
      }
      await write("sales", String(sale.id), "delete", null);
    }
    for (const i of ((await tables.incidents.toArray()) as Row[]).filter(inProp)) await write("incidents", String(i.id), "delete", null);
    for (const c of ((await tables.charges.toArray()) as Row[]).filter(inProp)) await write("charges", String(c.id), "delete", null);
    for (const c of ((await tables.costs.toArray()) as Row[]).filter(inProp)) await write("costs", String(c.id), "delete", null);
    for (const d of ((await tables.docs.toArray()) as Row[]).filter(inProp)) await write("docs", String(d.id), "delete", null);
    void agency;
    await write("properties", String(row.id), "delete", null);
    return { ok: true };
  }

  // ————— Locataires / propriétaires —————
  if (p === "/api/tenants" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const name = optStr(b.name, 200);
    if (!name) throw new LocalError("Le nom est requis");
    const agency = await agencyRow();
    const now = new Date().toISOString();
    const id = rid();
    const row: Row = {
      id, agencyId: agency.id, name,
      type: b.type ? String(b.type) : "INDIVIDUAL",
      email: optStr(b.email, 200), phone: optStr(b.phone, 40),
      idNumber: optStr(b.idNumber, 100), profession: optStr(b.profession, 120),
      employer: optStr(b.employer, 200), guarantor: optStr(b.guarantor, 200),
      address: optStr(b.address, 300), notes: optStr(b.notes, 1000),
      createdAt: now, updatedAt: now, deletedAt: null,
    };
    await write("tenants", id, "create", row);
    return { id };
  }
  if (seg[0] === "api" && seg[1] === "tenants" && seg[2] && method === "PATCH") {
    await staffUser();
    const b = body as Row;
    const row = await alive<Row>("tenants", seg[2]);
    for (const k of ["name", "email", "phone", "idNumber", "profession", "employer", "guarantor", "address"]) {
      if (b[k] !== undefined) row[k] = optStr(b[k], 300);
    }
    if (b.notes !== undefined) row.notes = optStr(b.notes, 1000);
    if (b.type !== undefined) row.type = String(b.type);
    await write("tenants", String(row.id), "update", row);
    return { ok: true };
  }
  if (seg[0] === "api" && seg[1] === "tenants" && seg[2] && method === "DELETE") {
    await staffUser();
    await alive<Row>("tenants", seg[2]);
    await write("tenants", seg[2], "delete", null);
    return { ok: true };
  }

  if (p === "/api/owners" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const name = optStr(b.name, 200);
    if (!name) throw new LocalError("Le nom est requis");
    const agency = await agencyRow();
    const now = new Date().toISOString();
    const id = rid();
    const row: Row = {
      id, agencyId: agency.id, name,
      type: b.type ? String(b.type) : "INDIVIDUAL",
      email: optStr(b.email, 200), phone: optStr(b.phone, 40),
      address: optStr(b.address, 300), notes: optStr(b.notes, 1000),
      createdAt: now, updatedAt: now, deletedAt: null,
    };
    await write("owners", id, "create", row);
    return { id };
  }
  if (seg[0] === "api" && seg[1] === "owners" && seg[2] && method === "PATCH") {
    await staffUser();
    const b = body as Row;
    const row = await alive<Row>("owners", seg[2]);
    for (const k of ["name", "email", "phone", "address"]) {
      if (b[k] !== undefined) row[k] = optStr(b[k], 300);
    }
    if (b.notes !== undefined) row.notes = optStr(b.notes, 1000);
    if (b.type !== undefined) row.type = String(b.type);
    await write("owners", String(row.id), "update", row);
    return { ok: true };
  }
  if (seg[0] === "api" && seg[1] === "owners" && seg[2] && method === "DELETE") {
    await staffUser();
    await alive<Row>("owners", seg[2]);
    await write("owners", seg[2], "delete", null);
    return { ok: true };
  }

  // ————— Charges —————
  if (p === "/api/charges" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const agency = await agencyRow();
    const label = optStr(b.label, 200);
    const propertyId = b.propertyId ? String(b.propertyId) : null;
    const amount = requireAmount(b.amount, "Montant");
    const date = parseFlexibleDate(b.date) ?? new Date();
    const status = b.status && (CHARGE_STATUS as readonly string[]).includes(String(b.status)) ? String(b.status) : "TO_PAY";
    const now = new Date().toISOString();
    const id = rid();
    const row: Row = {
      id, agencyId: agency.id, propertyId,
      category: String(b.category || "OTHER"), label, amount,
      currency: String(b.currency || "GNF"),
      rate: b.rate != null && Number.isFinite(Number(b.rate)) ? Number(b.rate) : 1,
      frequency: ["ONE_TIME", "MONTHLY", "QUARTERLY", "YEARLY"].includes(String(b.frequency)) ? String(b.frequency) : "ONE_TIME",
      date: date.toISOString(), paidBy: optStr(b.paidBy, 200),
      rebillable: !!b.rebillable, status, supplier: optStr(b.supplier, 200),
      budget: b.budget != null && Number(b.budget) > 0 ? Number(b.budget) : null,
      notes: optStr(b.notes, 1000),
      createdAt: now, updatedAt: now, deletedAt: null,
    };
    await write("charges", id, "create", row);
    if (status === "PAID") {
      // Charge payée immédiatement → sortie de trésorerie (une seule fois)
      await createTxLocal({
        propertyId, accountId: b.accountId ? String(b.accountId) : null,
        type: "OUT", category: String(b.category || "OTHER"),
        label: `Charge — ${label ?? id}`, amount, currency: "GNF",
        date: date > new Date() ? new Date() : date,
        refType: "CHARGE", refId: id,
        notes: optStr(b.notes, 500),
      });
    }
    return { id, occurrences: 1 };
  }
  if (seg[0] === "api" && seg[1] === "charges" && seg[2] && method === "PATCH") {
    await staffUser();
    const b = body as Row;
    const row = await alive<Row>("charges", seg[2]);
    if (b.status) {
      const status = String(b.status);
      if (!(CHARGE_STATUS as readonly string[]).includes(status)) throw new LocalError("Valeur invalide pour « Statut »");
      if (row.status !== status) {
        row.status = status;
        await write("charges", String(row.id), "update", row);
        if (status === "PAID") {
          // Passage à payée → sortie de trésorerie (une seule fois)
          const existing = ((await tables.txs.toArray()) as Row[]).find(
            (t) => t.refType === "CHARGE" && t.refId === row.id && !t.deletedAt
          );
          if (!existing) {
            const cdate = D(row.date as string);
            await createTxLocal({
              propertyId: row.propertyId ? String(row.propertyId) : null,
              accountId: b.accountId ? String(b.accountId) : null,
              type: "OUT", category: String(row.category ?? "OTHER"),
              label: `Charge — ${row.label ?? row.id}`,
              amount: Number(row.amount), currency: "GNF",
              date: cdate > new Date() ? new Date() : cdate,
              refType: "CHARGE", refId: String(row.id),
              notes: (row.notes as string | null) ?? null,
            });
          }
        } else {
          // Retour à impayé → suppression du mouvement + solde restauré
          const existing = ((await tables.txs.toArray()) as Row[]).find(
            (t) => t.refType === "CHARGE" && t.refId === row.id && !t.deletedAt
          );
          if (existing) await deleteTxLocal(String(existing.id));
        }
      }
    }
    if (b.label !== undefined) row.label = optStr(b.label, 200);
    if (b.notes !== undefined) row.notes = optStr(b.notes, 1000);
    if (b.supplier !== undefined) row.supplier = optStr(b.supplier, 200);
    return { ok: true };
  }
  if (seg[0] === "api" && seg[1] === "charges" && seg[2] && method === "DELETE") {
    await staffUser();
    await alive<Row>("charges", seg[2]);
    await write("charges", seg[2], "delete", null);
    return { ok: true };
  }

  // ————— Coûts —————
  if (p === "/api/costs" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const agency = await agencyRow();
    if (!b.propertyId) throw new LocalError("Bien requis");
    const label = optStr(b.label, 200);
    if (!label) throw new LocalError("Libellé requis");
    const amount = requireAmount(b.amount, "Montant");
    const now = new Date().toISOString();
    const id = rid();
    const row: Row = {
      id, agencyId: agency.id, propertyId: String(b.propertyId),
      category: String(b.category || "OTHER"), label, amount,
      currency: String(b.currency || "GNF"),
      rate: b.rate != null && Number.isFinite(Number(b.rate)) ? Number(b.rate) : 1,
      date: (parseFlexibleDate(b.date) ?? new Date()).toISOString(),
      vendor: optStr(b.vendor, 200), notes: optStr(b.notes, 1000),
      createdAt: now, updatedAt: now, deletedAt: null,
    };
    await write("costs", id, "create", row);
    return { id };
  }
  if (seg[0] === "api" && seg[1] === "costs" && seg[2] && method === "DELETE") {
    await staffUser();
    await alive<Row>("costs", seg[2]);
    await write("costs", seg[2], "delete", null);
    return { ok: true };
  }

  // ————— Documents —————
  if (p === "/api/docs" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const agency = await agencyRow();
    const name = optStr(b.name, 200);
    if (!name) throw new LocalError("Le nom du document est requis");
    const dataUrl = typeof b.dataUrl === "string" && b.dataUrl ? b.dataUrl : null;
    if (dataUrl && !isSafeDocumentDataUrl(dataUrl)) {
      throw new LocalError("Format de fichier non autorisé (images ou PDF uniquement)", 415);
    }
    const now = new Date().toISOString();
    const id = rid();
    const row: Row = {
      id, agencyId: agency.id,
      propertyId: b.propertyId ? String(b.propertyId) : null,
      leaseId: b.leaseId ? String(b.leaseId) : null,
      name, category: String(b.category || "OTHER"),
      fileName: optStr(b.fileName, 255), mimeType: optStr(b.mimeType, 120),
      size: b.size != null ? Number(b.size) : null,
      dataUrl, docDate: b.docDate ? (parseFlexibleDate(b.docDate) ?? null)?.toISOString() ?? null : null,
      expiryDate: b.expiryDate ? (parseFlexibleDate(b.expiryDate) ?? null)?.toISOString() ?? null : null,
      tags: optStr(b.tags, 300), comment: optStr(b.comment, 2000),
      createdAt: now, updatedAt: now, deletedAt: null,
    };
    await write("docs", id, "create", row);
    return { id, fileStored: !!dataUrl };
  }
  if (seg[0] === "api" && seg[1] === "docs" && seg[2] && method === "DELETE") {
    await staffUser();
    await alive<Row>("docs", seg[2]);
    await write("docs", seg[2], "delete", null);
    return { ok: true };
  }

  // ————— Interventions —————
  if (p === "/api/incidents" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const agency = await agencyRow();
    const title = optStr(b.title, 200);
    if (!title) throw new LocalError("Intitulé requis");
    if (b.leaseId) {
      const lease = (await tables.leases.get(String(b.leaseId))) as Row | undefined;
      if (!lease || lease.deletedAt) throw new LocalError("Bail introuvable", 404);
    } else if (b.propertyId) {
      const prop = (await tables.properties.get(String(b.propertyId))) as Row | undefined;
      if (!prop || prop.deletedAt) throw new LocalError("Bien introuvable", 404);
    }
    const now = new Date().toISOString();
    const id = rid();
    const row: Row = {
      id, agencyId: agency.id,
      propertyId: b.propertyId ? String(b.propertyId) : null,
      leaseId: b.leaseId ? String(b.leaseId) : null,
      title, description: optStr(b.description, 2000),
      severity: ["LOW", "MEDIUM", "HIGH", "URGENT"].includes(String(b.severity)) ? String(b.severity) : "MEDIUM",
      status: "OPEN", reportedAt: now, resolvedAt: null,
      cost: null, chargeId: null,
      createdAt: now, updatedAt: now, deletedAt: null,
    };
    await write("incidents", id, "create", row);
    return { id };
  }
  if (seg[0] === "api" && seg[1] === "incidents" && seg[2] && method === "PATCH") {
    await staffUser();
    const b = body as Row;
    const row = await alive<Row>("incidents", seg[2]);
    if (b.status && ["OPEN", "IN_PROGRESS", "RESOLVED", "CANCELLED"].includes(String(b.status))) {
      row.status = String(b.status);
      if (row.status === "RESOLVED" && !row.resolvedAt) row.resolvedAt = new Date().toISOString();
      if (row.status === "CANCELLED") row.resolvedAt = null;
    }
    if (b.cost !== undefined) row.cost = b.cost != null && Number(b.cost) > 0 ? Number(b.cost) : null;
    if (b.description !== undefined) row.description = optStr(b.description, 2000);
    if (b.title !== undefined && optStr(b.title, 200)) row.title = optStr(b.title, 200);
    await write("incidents", String(row.id), "update", row);
    return { ok: true };
  }
  if (seg[0] === "api" && seg[1] === "incidents" && seg[2] && method === "DELETE") {
    await staffUser();
    await alive<Row>("incidents", seg[2]);
    await write("incidents", seg[2], "delete", null);
    return { ok: true };
  }

  // ————— Factures —————
  if (p === "/api/invoices" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const agency = await agencyRow();
    const invoiceType = String(b.type || "INVOICE");
    if (!["RECEIPT", "INVOICE", "PROFORMA", "CREDIT", "CHARGES"].includes(invoiceType)) {
      throw new LocalError("Type de facture invalide");
    }
    const lines = Array.isArray(b.lines)
      ? (b.lines as Array<Record<string, unknown>>)
        .map((l) => ({ label: String(l.label ?? "").slice(0, 300), amount: Number(l.amount) || 0 }))
        .filter((l) => l.label && l.amount !== 0)
      : [];
    if (lines.length === 0) throw new LocalError("Au moins une ligne est requise");
    const subtotal = lines.reduce((s, l) => s + l.amount, 0);
    const taxScope = invoiceType === "CHARGES" ? ["CHARGES", "ALL"] : ["RENT", "ALL"];
    const taxes = ((await tables.taxes.toArray()) as Row[]).filter(
      (t) => t.agencyId === agency.id && !t.deletedAt && t.active && taxScope.includes(String(t.appliesTo))
    );
    const taxLines = taxes.map((t) => ({
      name: t.name, rate: t.rate, amount: Math.round((subtotal * Number(t.rate)) / 100),
    }));
    const total = subtotal + taxLines.reduce((s, t) => s + t.amount, 0);
    const number = await nextDocNumber(invoiceType);
    const chargeIds = Array.isArray(b.chargeIds) ? (b.chargeIds as unknown[]).map(String) : [];
    const now = new Date().toISOString();
    const id = rid();
    const row: Row = {
      id, agencyId: agency.id, number, type: invoiceType,
      leaseId: b.leaseId ? String(b.leaseId) : null,
      tenantId: b.tenantId ? String(b.tenantId) : null,
      propertyId: b.propertyId ? String(b.propertyId) : null,
      date: (parseFlexibleDate(b.date) ?? new Date()).toISOString(),
      periodLabel: optStr(b.periodLabel, 100),
      status: invoiceType === "PROFORMA" ? "DRAFT" : "ISSUED",
      subtotal, taxesJson: JSON.stringify(taxLines), total,
      currency: String(b.currency || "GNF"),
      clientName: optStr(b.clientName, 200), clientInfo: optStr(b.clientInfo, 300),
      notes: optStr(b.notes, 1000) ?? (chargeIds.length > 0 ? `Refacturation de ${chargeIds.length} charge(s) au locataire.` : null),
      linesJson: JSON.stringify(lines),
      refsJson: chargeIds.length > 0 ? JSON.stringify({ chargeIds }) : null,
      createdAt: now, updatedAt: now, deletedAt: null,
    };
    await write("invoices", id, "create", row);
    return { id, number };
  }
  if (seg[0] === "api" && seg[1] === "invoices" && seg[2] && method === "PATCH") {
    await staffUser();
    const b = body as Row;
    const inv = await alive<Row>("invoices", seg[2]);
    if (b.action === "convert") {
      if (inv.type !== "PROFORMA") throw new LocalError("Seule une proforma peut être convertie", 400);
      if (inv.status === "CANCELLED") throw new LocalError("Proforma annulée — conversion impossible", 400);
      if (String(inv.notes ?? "").includes("Convertie en ")) {
        throw new LocalError("Cette proforma a déjà été convertie en facture — conversion unique.", 409);
      }
      const number = await nextDocNumber("INVOICE");
      const agency = await agencyRow();
      const now = new Date().toISOString();
      const id = rid();
      const created: Row = {
        id, agencyId: agency.id, number, type: "INVOICE",
        leaseId: inv.leaseId ?? null, tenantId: inv.tenantId ?? null,
        propertyId: inv.propertyId ?? null,
        date: now, periodLabel: inv.periodLabel ?? null,
        status: "ISSUED", subtotal: inv.subtotal,
        taxesJson: inv.taxesJson ?? "[]", total: inv.total,
        currency: inv.currency ?? "GNF",
        clientName: inv.clientName ?? null, clientInfo: inv.clientInfo ?? null,
        notes: [inv.notes ?? null, `Convertie depuis la proforma ${inv.number}`].filter(Boolean).join("\n"),
        linesJson: inv.linesJson ?? "[]", refsJson: inv.refsJson ?? null,
        createdAt: now, updatedAt: now, deletedAt: null,
      };
      await write("invoices", id, "create", created);
      inv.notes = [inv.notes ?? null, `Convertie en ${number}`].filter(Boolean).join("\n");
      await write("invoices", String(inv.id), "update", inv);
      return { id, number };
    }
    if (b.status) {
      const status = String(b.status);
      if (!(status in INVOICE_STATUS)) throw new LocalError("Valeur invalide pour « Statut »");
      inv.status = status;
      await write("invoices", String(inv.id), "update", inv);
      return { ok: true };
    }
    return { ok: true };
  }
  if (seg[0] === "api" && seg[1] === "invoices" && seg[2] && method === "DELETE") {
    await staffUser();
    await alive<Row>("invoices", seg[2]);
    await write("invoices", seg[2], "delete", null);
    return { ok: true };
  }

  // ————— Ventes + échéanciers —————
  if (p === "/api/sales" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const agency = await agencyRow();
    const propertyId = String(b.propertyId ?? "");
    const prop = (await tables.properties.get(propertyId)) as Row | undefined;
    if (!prop || prop.deletedAt || prop.agencyId !== agency.id) throw new LocalError("Bien introuvable", 404);
    const buyerName = optStr(b.buyerName, 200);
    if (!buyerName) throw new LocalError("Acheteur requis");
    const salePrice = requireAmount(b.salePrice, "Prix de vente");
    const status = ["LISTED", "SOLD", "CANCELLED"].includes(String(b.status)) ? String(b.status) : "LISTED";
    const paymentMode = ["CASH", "INSTALLMENTS"].includes(String(b.paymentMode)) ? String(b.paymentMode) : "CASH";

    const now = new Date().toISOString();
    const id = rid();
    const row: Row = {
      id, agencyId: agency.id, propertyId, buyerName,
      buyerPhone: optStr(b.buyerPhone, 40), buyerEmail: optStr(b.buyerEmail, 200),
      listPrice: b.listPrice != null && Number(b.listPrice) > 0 ? Number(b.listPrice) : null,
      listDate: b.listDate ? (parseFlexibleDate(b.listDate) ?? null)?.toISOString() ?? null : null,
      salePrice, saleDate: (parseFlexibleDate(b.saleDate) ?? new Date()).toISOString(),
      fees: b.fees != null && Number(b.fees) > 0 ? Number(b.fees) : 0,
      paymentMode, status, notes: optStr(b.notes, 1000),
      createdAt: now, updatedAt: now, deletedAt: null,
    };
    await write("sales", id, "create", row);

    if (status === "SOLD") {
      prop.status = "SOLD";
      prop.purpose = "SALE";
      await write("properties", propertyId, "update", prop);
      // Termine les baux actifs + annule les échéances futures
      const activeLeases = ((await tables.leases.toArray()) as Row[]).filter(
        (l) => l.agencyId === agency.id && !l.deletedAt && l.propertyId === propertyId && l.status === "ACTIVE"
      );
      for (const l of activeLeases) {
        l.status = "ENDED";
        await write("leases", String(l.id), "update", l);
        const upcoming = ((await tables.dues.toArray()) as Row[]).filter(
          (d) => d.leaseId === l.id && d.status === "UPCOMING" && !d.deletedAt
        );
        for (const d of upcoming) await write("dues", String(d.id), "delete", null);
      }
      if (activeLeases.length) await refreshParentStatus(propertyId);
      // Mouvement IN sauf vente échelonnée (un Tx par mensualité encaissée)
      if (paymentMode !== "INSTALLMENTS") {
        const existingTx = ((await tables.txs.toArray()) as Row[]).find(
          (t) => t.refType === "SALE" && t.refId === id && !t.deletedAt
        );
        if (!existingTx) {
          await createTxLocal({
            propertyId, accountId: b.accountId ? String(b.accountId) : null,
            type: "IN", category: "VENTE",
            label: `Prix de vente — ${optStr(b.propertyName, 200) ?? "bien"}`,
            amount: salePrice, currency: "GNF",
            date: D(row.saleDate as string),
            refType: "SALE", refId: id,
          });
        }
      }
    } else if (status === "LISTED") {
      prop.status = "FOR_SALE";
      prop.purpose = "SALE";
      await write("properties", propertyId, "update", prop);
    }
    return { id };
  }

  if (seg[0] === "api" && seg[1] === "sales" && seg[2] && seg[3] === "installments" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const agency = await agencyRow();
    const sale = await alive<Row>("sales", seg[2]);
    if (b.mode === "manual") {
      const amount = requireAmount(b.amount, "Montant");
      const dueDate = parseFlexibleDate(b.dueDate);
      if (!dueDate) throw new LocalError("Date d'échéance requise");
      const id = rid();
      const now = new Date().toISOString();
      const row: Row = {
        id, agencyId: agency.id, saleId: String(sale.id),
        dueDate: dueDate.toISOString(), amount,
        label: optStr(b.label, 120), status: "PLANNED", paidAt: null, txId: null,
        createdAt: now, updatedAt: now, deletedAt: null,
      };
      await write("saleInstallments", id, "create", row);
      return { id };
    }
    // Génération automatique sur le solde restant
    const existing = ((await tables.saleInstallments.toArray()) as Row[]).filter(
      (i) => i.saleId === sale.id && !i.deletedAt
    );
    const plannedTotal = existing.reduce((s, i) => s + Number(i.amount), 0);
    const remaining = Number(sale.salePrice) - plannedTotal;
    if (remaining <= 0) throw new LocalError("Le prix de vente est déjà entièrement planifié.", 409);
    const monthlyAmount = Number(b.monthlyAmount);
    let count = Number(b.count);
    let per: number;
    if (Number.isFinite(monthlyAmount) && monthlyAmount > 0) {
      count = Math.ceil(remaining / monthlyAmount);
      per = monthlyAmount;
    } else {
      if (!Number.isInteger(count) || count < 1 || count > 120) {
        throw new LocalError("Nombre de mensualités invalide (1–120)");
      }
      per = Math.round(remaining / count);
    }
    if (per <= 0) throw new LocalError("Mensualité trop faible");
    const startDate = parseFlexibleDate(b.startDate) ?? new Date();
    const now = new Date().toISOString();
    let left = remaining;
    let created = 0;
    for (let k = 0; k < count && left > 0; k++) {
      const dueDate = new Date(startDate);
      dueDate.setMonth(dueDate.getMonth() + k);
      const amount = Math.min(per, left);
      const iid = rid();
      await write("saleInstallments", iid, "create", {
        id: iid, agencyId: agency.id, saleId: String(sale.id),
        dueDate: dueDate.toISOString(), amount, label: null,
        status: "PLANNED", paidAt: null, txId: null,
        createdAt: now, updatedAt: now, deletedAt: null,
      });
      left -= amount;
      created++;
    }
    return { created, total: remaining };
  }

  if (seg[0] === "api" && seg[1] === "installments" && seg[2] && method === "PATCH") {
    await staffUser();
    const b = body as Row;
    const inst = await alive<Row>("saleInstallments", seg[2]);
    if (b.action === "pay") {
      if (inst.status === "PAID") throw new LocalError("Échéance déjà encaissée", 409);
      const sale = await alive<Row>("sales", String(inst.saleId));
      const date = parseFlexibleDate(b.date) ?? new Date();
      const propName = String(((await tables.properties.get(String(sale.propertyId))) as Row | undefined)?.name ?? "");
      const txRow = await createTxLocal({
        propertyId: String(sale.propertyId),
        accountId: b.accountId ? String(b.accountId) : null,
        type: "IN", category: "VENTE",
        label: `Encaissement vente — ${propName}${inst.label ? ` (${inst.label})` : ""}`,
        amount: Number(inst.amount), currency: "GNF", date,
        refType: "SALE", refId: String(inst.saleId),
        notes: [b.reference ? `Réf. ${String(b.reference).slice(0, 120)}` : null, b.notes ? String(b.notes).slice(0, 500) : null].filter(Boolean).join(" — ") || null,
      });
      inst.status = "PAID";
      inst.paidAt = date.toISOString();
      inst.txId = txRow.id;
      await write("saleInstallments", String(inst.id), "update", inst);
      return { ok: true, txId: txRow.id, paidAt: inst.paidAt };
    }
    if (b.action === "unpay") {
      if (inst.status !== "PAID" || !inst.txId) {
        throw new LocalError("Cette échéance n'est pas encaissée", 409);
      }
      await deleteTxLocal(String(inst.txId));
      inst.status = "PLANNED";
      inst.paidAt = null;
      inst.txId = null;
      await write("saleInstallments", String(inst.id), "update", inst);
      return { ok: true };
    }
    // Édition d'une échéance planifiée uniquement
    if (inst.status === "PAID") {
      throw new LocalError("Échéance déjà encaissée — annulez l'encaissement pour la modifier.", 409);
    }
    if (b.amount !== undefined) inst.amount = requireAmount(b.amount, "Montant");
    if (b.dueDate !== undefined) {
      const dd = parseFlexibleDate(b.dueDate);
      if (dd) inst.dueDate = dd.toISOString();
    }
    if (b.label !== undefined) inst.label = optStr(b.label, 120);
    await write("saleInstallments", String(inst.id), "update", inst);
    return { ok: true };
  }

  if (seg[0] === "api" && seg[1] === "installments" && seg[2] && method === "DELETE") {
    await staffUser();
    const inst = await alive<Row>("saleInstallments", seg[2]);
    if (inst.status === "PAID") throw new LocalError("Échéance encaissée — annulez l'encaissement d'abord.", 409);
    await write("saleInstallments", seg[2], "delete", null);
    return { ok: true };
  }

  // ————— Paramétrage : comptes / taxes / taux —————
  if (p === "/api/settings" && method === "POST") {
    await staffUser();
    const b = body as Row;
    const agency = await agencyRow();
    const kind = String(b.kind ?? "");
    if (kind === "account") {
      const name = optStr(b.name, 200) || "Nouveau compte";
      const type = b.type && String(b.type) in ACCOUNT_TYPES ? String(b.type) : "CASH";
      const balance = Number(b.balance) || 0;
      if (!Number.isFinite(balance)) throw new LocalError("Solde invalide");
      const now = new Date().toISOString();
      const id = rid();
      const row: Row = {
        id, agencyId: agency.id, name, type, balance,
        createdAt: now, updatedAt: now, deletedAt: null,
      };
      await write("accounts", id, "create", row);
      if (balance !== 0) {
        // Solde d'ouverture matérialisé en Tx (invariant solde = Σ mouvements)
        await createTxLocal({
          accountId: id, type: balance > 0 ? "IN" : "OUT",
          category: "OTHER", label: "Solde d'ouverture",
          amount: Math.abs(balance), currency: "GNF", date: new Date(),
          refType: "OPENING", refId: id, notes: "Solde initial du compte",
        });
      }
      return { id };
    }
    if (kind === "tax") {
      const name = optStr(b.name, 120);
      if (!name) throw new LocalError("Nom requis");
      const rate = Number(b.rate) || 0;
      if (rate < 0 || rate > 100) throw new LocalError("Taux invalide (0–100)");
      const now = new Date().toISOString();
      const id = rid();
      await write("taxes", id, "create", {
        id, agencyId: agency.id, name, rate,
        appliesTo: ["RENT", "CHARGES", "ALL"].includes(String(b.appliesTo)) ? String(b.appliesTo) : "ALL",
        active: b.active === undefined ? true : !!b.active,
        createdAt: now, updatedAt: now, deletedAt: null,
      });
      return { id };
    }
    if (kind === "fx") {
      const code = optStr(b.code, 3)?.toUpperCase();
      if (!code || code.length !== 3) throw new LocalError("Code devise invalide (3 lettres)");
      const rate = Number(b.rate);
      if (!Number.isFinite(rate) || rate <= 0) throw new LocalError("Taux invalide");
      const now = new Date().toISOString();
      const id = rid();
      await write("fxRates", id, "create", {
        id, agencyId: agency.id, code, rate,
        updatedAt: now, deletedAt: null,
      });
      return { id };
    }
    throw new LocalError("Type inconnu");
  }

  if (p === "/api/settings" && method === "PATCH") {
    await staffUser();
    const b = body as Row;
    const kind = String(b.kind ?? "");
    const id = String(b.id ?? "");
    if (kind === "tax" && id) {
      const row = await alive<Row>("taxes", id);
      row.active = !!b.active;
      await write("taxes", id, "update", row);
      return { ok: true };
    }
    if (kind === "fx" && id) {
      const row = await alive<Row>("fxRates", id);
      const rate = Number(b.rate);
      if (!Number.isFinite(rate) || rate <= 0) throw new LocalError("Taux invalide");
      row.rate = rate;
      await write("fxRates", id, "update", row);
      return { ok: true };
    }
    if (kind === "account" && id) {
      const row = await alive<Row>("accounts", id);
      if (b.name !== undefined) row.name = optStr(b.name, 200) || String(row.name);
      if (b.type !== undefined && String(b.type) in ACCOUNT_TYPES) row.type = String(b.type);
      await write("accounts", id, "update", row);
      return { ok: true };
    }
    throw new LocalError("Type inconnu");
  }

  if (p === "/api/settings" && method === "DELETE") {
    await staffUser();
    const kind = q.get("kind") ?? "";
    const id = q.get("id") ?? "";
    if (!id) throw new LocalError("id requis");
    if (kind === "tax" || kind === "fx") {
      await alive<Row>(kind === "tax" ? "taxes" : "fxRates", id);
      await write(kind === "tax" ? "taxes" : "fxRates", id, "delete", null);
      return { ok: true };
    }
    if (kind === "account") {
      // Tx d'ouverture supprimées avec le compte ; mouvements réels = garde 409
      const openings = ((await tables.txs.toArray()) as Row[]).filter(
        (t) => t.accountId === id && t.refType === "OPENING" && !t.deletedAt
      );
      for (const t of openings) await deleteTxLocal(String(t.id));
      const remaining = ((await tables.txs.toArray()) as Row[]).filter(
        (t) => t.accountId === id && !t.deletedAt
      );
      if (remaining.length > 0) {
        throw new LocalError(
          `Ce compte porte ${remaining.length} mouvement(s) — supprimez ou réaffectez-les d'abord.`,
          409
        );
      }
      await write("accounts", id, "delete", null);
      return { ok: true };
    }
    throw new LocalError("Type inconnu");
  }

  // Route non émulée hors ligne → le transport retentera en ligne
  return null;
}

/** Recalcule le statut du parent (immeuble) d'une unité — port de lib/property-status.ts. */
async function refreshParentStatus(propertyId: string): Promise<void> {
  try {
    const unit = (await tables.properties.get(propertyId)) as Row | undefined;
    if (!unit || unit.deletedAt || !unit.parentId) return;
    const parent = (await tables.properties.get(String(unit.parentId))) as Row | undefined;
    if (!parent || parent.deletedAt || parent.type !== "BUILDING") return;
    const OVERRIDABLE = ["AVAILABLE", "RENTED", "PARTIALLY_RENTED"];
    if (!OVERRIDABLE.includes(String(parent.status))) return;
    const children = ((await tables.properties.toArray()) as Row[]).filter(
      (c) => c.parentId === parent.id && !c.deletedAt
    );
    const rentable = children.filter(
      (c) => c.purpose === "RENTAL" || c.purpose === "PENDING"
    );
    if (rentable.length === 0) return;
    const rentableIds = new Set(rentable.map((c) => String(c.id)));
    const activeLeases = ((await tables.leases.toArray()) as Row[]).filter(
      (l) => !l.deletedAt && l.status === "ACTIVE" && rentableIds.has(String(l.propertyId))
    ).length;
    const status =
      activeLeases === 0 ? "AVAILABLE" : activeLeases >= rentable.length ? "RENTED" : "PARTIALLY_RENTED";
    if (status !== parent.status) {
      parent.status = status;
      await write("properties", String(parent.id), "update", parent);
    }
  } catch {
    // Recalcul cosmétique : ne jamais bloquer l'opération appelante
  }
}
