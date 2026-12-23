import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { db } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { PLANS } from "@/lib/plans";

/**
 * PUSH serveur : applique un lot de changeLogs du client.
 * LWW : la ligne serveur n'est écrasée que si l'horodatage client est plus récent
 * (horodatages futurs > 5 min ramenés à l'heure serveur — un poste à l'horloge
 * en avance ne doit pas gagner indéfiniment).
 * Isolation multi-tenant : une ligne existante n'est modifiable que si elle
 * appartient à l'agence du JWT.
 * Champs : liste blanche par table (le client ne peut pas écrire id/agencyId
 * ni une colonne hors schéma).
 * Tombstones : marquage deletedAt (purge serveur après 30 j).
 * Refuse si l'agence est suspendue / essai expiré sans licence (consultation seule).
 */
const JWT_SECRET = process.env.JWT_SECRET || "";

// ————— Champs autorisés par table (anti mass-assignment) —————
// Dérivé du schéma Prisma, hors id/agencyId (posés côté serveur) et hors
// relations inverses. Tout autre champ du payload est ignoré.
const FIELD_WHITELIST: Record<string, string[]> = {
  owner: ["name", "type", "email", "phone", "address", "notes", "createdAt", "updatedAt", "deletedAt"],
  property: ["ownerId", "parentId", "name", "reference", "type", "customType", "address", "city", "gpsLat", "gpsLng", "areaSqm", "rooms", "level", "description", "photoUrl", "purpose", "status", "acquisitionMode", "targetRent", "currentValue", "createdAt", "updatedAt", "deletedAt"],
  tenant: ["name", "type", "email", "phone", "idNumber", "profession", "employer", "guarantor", "address", "notes", "createdAt", "updatedAt", "deletedAt"],
  lease: ["propertyId", "tenantId", "startDate", "endDate", "renewal", "rentAmount", "chargesAmount", "currency", "frequency", "dueDay", "deposit", "advance", "chargesIncluded", "clauses", "status", "depositReturnedAt", "notes", "createdAt", "updatedAt", "deletedAt"],
  due: ["leaseId", "propertyId", "tenantId", "dueDate", "amount", "paidAmount", "status", "createdAt", "updatedAt", "deletedAt"],
  payment: ["leaseId", "dueId", "propertyId", "tenantId", "amount", "currency", "method", "reference", "date", "notes", "invoiceId", "createdAt", "updatedAt", "deletedAt"],
  invoice: ["number", "type", "leaseId", "tenantId", "propertyId", "paymentId", "date", "periodLabel", "status", "subtotal", "taxesJson", "total", "currency", "clientName", "clientInfo", "notes", "linesJson", "refsJson", "createdAt", "updatedAt", "deletedAt"],
  sale: ["propertyId", "buyerName", "buyerPhone", "buyerEmail", "listPrice", "listDate", "salePrice", "saleDate", "fees", "paymentMode", "status", "notes", "createdAt", "updatedAt", "deletedAt"],
  charge: ["propertyId", "category", "label", "amount", "currency", "rate", "frequency", "date", "paidBy", "rebillable", "status", "supplier", "budget", "notes", "createdAt", "updatedAt", "deletedAt"],
  cost: ["propertyId", "category", "label", "amount", "currency", "rate", "date", "vendor", "notes", "createdAt", "updatedAt", "deletedAt"],
  doc: ["propertyId", "name", "category", "fileName", "mimeType", "size", "dataUrl", "docDate", "expiryDate", "tags", "comment", "createdAt", "updatedAt", "deletedAt"],
  tx: ["propertyId", "accountId", "type", "category", "label", "amount", "currency", "date", "refType", "refId", "notes", "createdAt", "updatedAt", "deletedAt"],
  account: ["name", "type", "balance", "updatedAt", "deletedAt"],
  tax: ["name", "rate", "appliesTo", "active", "updatedAt", "deletedAt"],
  fxRate: ["code", "rate", "updatedAt", "deletedAt"],
  incident: ["propertyId", "leaseId", "title", "description", "severity", "status", "reportedAt", "resolvedAt", "cost", "chargeId", "createdAt", "updatedAt", "deletedAt"],
  saleInstallment: ["saleId", "dueDate", "amount", "label", "status", "paidAt", "txId", "createdAt", "updatedAt", "deletedAt"],
};

// Décalage d'horloge toléré pour la résolution LWW.
const CLOCK_SKEW_MS = 5 * 60_000;

/** Parse et valide un horodatage client ; ramené à l'heure serveur s'il est dans le futur. */
function parseChangeTime(raw: string): Date | null {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  const now = Date.now();
  return d.getTime() > now + CLOCK_SKEW_MS ? new Date(now) : d;
}

/** Ne retient que les colonnes autorisées pour cette table. */
function pickFields(table: string, data: Record<string, unknown>): Record<string, unknown> {
  const allowed = FIELD_WHITELIST[table];
  if (!allowed) return {};
  const out: Record<string, unknown> = {};
  for (const k of allowed) if (k in data) out[k] = data[k];
  return out;
}

interface JwtPayload {
  sub: string;
  agencyId: string;
  role: string;
  exp: number;
}

function verifyJwt(token: string): JwtPayload | null {
  if (!JWT_SECRET) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const expected = crypto
    .createHmac("sha256", JWT_SECRET)
    .update(`${parts[0]}.${parts[1]}`)
    .digest();
  const sig = Buffer.from(parts[2].replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (sig.length !== expected.length || !crypto.timingSafeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"),
    );
    if (payload.exp * 1000 < Date.now()) return null;
    return payload as JwtPayload;
  } catch {
    return null;
  }
}

function auth(req: NextRequest): JwtPayload | null {
  const h = req.headers.get("authorization") || "";
  if (!h.startsWith("Bearer ")) return null;
  return verifyJwt(h.slice(7));
}

const MODEL_BY_TABLE: Record<string, string> = {
  owner: "owner", property: "property", tenant: "tenant", lease: "lease",
  due: "due", payment: "payment", invoice: "invoice", sale: "sale",
  charge: "charge", cost: "cost", doc: "doc", tx: "tx",
  account: "account", tax: "tax", fxRate: "fxRate", incident: "incident",
  saleInstallment: "saleInstallment",
};

function agencyLock(
  payload: JwtPayload,
  agency: { status: string; trialEndsAt: Date | null; plan: string; maxProperties: number } | null,
): string | null {
  if (!agency) return null;
  if (payload.role === "SUPERADMIN") return null;
  if (agency.status === "SUSPENDED") return "Ce compte est suspendu — contactez votre éditeur.";
  if (agency.status === "TRIAL" && agency.trialEndsAt && agency.trialEndsAt.getTime() < Date.now()) {
    return "Votre période d'essai est terminée — souscrivez un plan pour continuer.";
  }
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const payload = auth(req);
    if (!payload) return NextResponse.json({ error: "Authentification JWT requise" }, { status: 401 });
    const agency = await db.agency.findUnique({
      where: { id: payload.agencyId },
      select: { status: true, trialEndsAt: true, plan: true, maxProperties: true, invoiceCounter: true },
    });
    if (!agency) return NextResponse.json({ error: "Agence introuvable" }, { status: 404 });
    const lockReason = agencyLock(payload, agency);
    if (lockReason) {
      // Consultation seule : les lectures passent, les ÉCRITURES sont refusées
      return NextResponse.json({ error: lockReason, code: "WRITES_BLOCKED" }, { status: 423 });
    }

    const body = await req.json();
    const changes = Array.isArray(body.changes) ? body.changes.slice(0, 500) : [];
    let applied = 0;
    let rejected = 0;

    for (const c of changes) {
      const table = String(c.table ?? "");
      const entityId = String(c.entityId ?? "");
      const op = String(c.op ?? "");
      const at = parseChangeTime(c.at != null ? String(c.at) : new Date().toISOString());
      if (!at) { rejected++; continue; }
      // Pseudo-table « agency » : réintégration du compteur de numérotation
      // (factures/quittances émises hors ligne). MONOTONE — on garde le max,
      // jamais de retour arrière ; tout le reste de la ligne agence est ignoré.
      if (table === "agency") {
        const counter = Number((typeof c.data === "object" && c.data ? (c.data as Record<string, unknown>).invoiceCounter : NaN));
        if (op === "update" && Number.isInteger(counter) && counter > agency.invoiceCounter) {
          await db.agency.update({
            where: { id: payload.agencyId },
            data: { invoiceCounter: counter },
          });
          applied++;
        } else {
          applied++; // rien à faire (compteur déjà à jour) — pas une erreur
        }
        continue;
      }

      const model = MODEL_BY_TABLE[table];
      if (!model || !entityId || !["create", "update", "delete"].includes(op)) { rejected++; continue; }
      const delegate = (db as unknown as Record<string, {
        findUnique: (a: unknown) => Promise<Record<string, unknown> | null>;
        update: (a: unknown) => Promise<unknown>;
        upsert: (a: unknown) => Promise<unknown>;
      }>)[model];
      if (!delegate) { rejected++; continue; }

      const existing = await delegate.findUnique({ where: { id: entityId } });

      // ───── Isolation multi-tenant ─────
      // Une ligne existante n'est modifiable (update/delete) que si elle
      // appartient à l'agence du JWT — jamais à celle d'un autre client.
      if (existing && existing.agencyId !== payload.agencyId) { rejected++; continue; }

      if (op === "delete") {
        if (!existing) { applied++; continue; }
        const serverAt = String(existing.updatedAt ?? "");
        if (at > new Date(serverAt)) {
          await delegate.update({
            where: { id: entityId },
            data: { deletedAt: at, updatedAt: at } as never,
          });
          applied++;
        } else rejected++;
        continue;
      }

      const data = typeof c.data === "object" && c.data ? c.data : null;
      if (!data) { rejected++; continue; }
      // LWW : n'écrase pas une modification serveur plus récente
      const serverAt = String(existing?.updatedAt ?? "");
      if (existing && serverAt && new Date(serverAt) > at) { applied++; continue; }

      // Liste blanche : seuls les champs du schéma passent, l'horodatage
      // appliqué est celui (éventuellement ramené) de l'opération.
      const clean = pickFields(table, data);
      if (Object.keys(clean).length === 0) { rejected++; continue; }
      clean.updatedAt = at.toISOString();

      // Quota biens racines sur création
      if (table === "property" && !existing && !data.parentId && payload.role !== "SUPERADMIN") {
        const count = await db.property.count({ where: { agencyId: payload.agencyId, parentId: null } });
        if (count >= agency.maxProperties) { rejected++; continue; }
      }

      await delegate.upsert({
        where: { id: entityId },
        create: { ...clean, id: entityId, agencyId: payload.agencyId } as never,
        update: { ...clean } as never,
      });
      applied++;
    }

    await writeAudit(db, {
      action: "UPDATE",
      entity: "SyncBatch",
      label: `Sync push — ${applied} appliqué(s), ${rejected} rejeté(s)`,
      details: { applied, rejected, role: payload.role },
    });
    return NextResponse.json({ ok: true, applied, rejected });
  } catch (e) {
    console.error("[sync/push]", e);
    return NextResponse.json({ error: "Erreur de synchronisation" }, { status: 500 });
  }
}
