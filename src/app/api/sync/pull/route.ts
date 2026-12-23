import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { db } from "@/lib/db";

/**
 * PULL serveur : télécharge toutes les lignes du tenant (premier login)
 * ou les changements depuis un curseur (sync périodique).
 * Auth JWT Bearer — le tenant vient du payload du token, jamais du client.
 * Refuse si l'agence est SUSPENDED ou essai expiré sans licence.
 */
const JWT_SECRET = process.env.JWT_SECRET || "";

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

const SYNC_TABLES = [
  "owner", "property", "tenant", "lease", "due", "payment",
  "invoice", "sale", "charge", "cost", "doc", "tx",
  "account", "tax", "fxRate", "incident", "saleInstallment",
] as const;

const MODEL_BY_TABLE: Record<string, string> = {
  owner: "owner", property: "property", tenant: "tenant", lease: "lease",
  due: "due", payment: "payment", invoice: "invoice", sale: "sale",
  charge: "charge", cost: "cost", doc: "doc", tx: "tx",
  account: "account", tax: "tax", fxRate: "fxRate", incident: "incident",
  saleInstallment: "saleInstallment",
};

function agencyLock(
  payload: JwtPayload,
  agency: { status: string; trialEndsAt: Date | null } | null,
): string | null {
  if (!agency) return null;
  if (payload.role === "SUPERADMIN") return null;
  if (agency.status === "SUSPENDED") return "Ce compte est suspendu — contactez votre éditeur.";
  if (agency.status === "TRIAL" && agency.trialEndsAt && agency.trialEndsAt.getTime() < Date.now()) {
    return "Votre période d'essai est terminée — souscrivez un plan pour continuer.";
  }
  return null;
}

export async function GET(req: NextRequest) {
  try {
    const payload = auth(req);
    if (!payload) return NextResponse.json({ error: "Authentification JWT requise" }, { status: 401 });
    // Projection explicite : smtpPass est WRITE-ONLY (jamais envoyée aux
    // clients — elle finirait sinon dans le miroir local de chaque poste).
    const agency = await db.agency.findUnique({
      where: { id: payload.agencyId },
      select: {
        id: true, name: true, monogram: true, accentColor: true, currency: true,
        address: true, phone: true, email: true,
        status: true, plan: true, maxProperties: true, maxUsers: true,
        trialEndsAt: true, lastLoginAt: true, legalMentions: true,
        invoicePrefix: true, receiptPrefix: true, invoiceCounter: true,
        auditRetentionDays: true, lockedUntil: true,
        smtpHost: true, smtpPort: true, smtpUser: true, smtpFrom: true,
        smtpSecure: true, createdAt: true,
      },
    });
    const lockReason = agencyLock(payload, agency);
    if (lockReason) return NextResponse.json({ error: lockReason, code: "LICENSE_REQUIRED" }, { status: 423 });

    const full = req.nextUrl.searchParams.get("full") === "1";
    const sinceStr = req.nextUrl.searchParams.get("since") ?? "";
    const sinceDate = sinceStr ? new Date(sinceStr) : new Date("1970-01-01");
    const changes: Array<Record<string, unknown>> = [];

    for (const table of SYNC_TABLES) {
      const model = MODEL_BY_TABLE[table];
      const delegate = (db as unknown as Record<string, {
        findMany: (a: unknown) => Promise<Array<Record<string, unknown>>>;
      }>)[model];
      if (!delegate) continue;
      const rows = full
        ? await delegate.findMany({ where: { agencyId: payload.agencyId, deletedAt: null } })
        : await delegate.findMany({
            where: {
              agencyId: payload.agencyId,
              OR: [
                { updatedAt: { gt: sinceDate } },
                { deletedAt: { gte: sinceDate } },
              ],
            },
          });
      for (const row of rows) {
        const at = String(row.updatedAt ?? row.deletedAt ?? "");
        changes.push({
          table, entityId: row.id,
          op: row.deletedAt ? "delete" : "update",
          data: row.deletedAt ? null : row,
          at,
        });
      }
    }
    // Ligne agence : profil, compteurs de numérotation, préférences.
    // Toujours renvoyée (à chaque pull) : le client en a besoin pour l'habillage
    // ET la numérotation hors ligne des factures/quittances (compteur réintégré
    // au push, monotone). L'agence n'a pas de updatedAt — horodatage du pull.
    if (agency) {
      changes.push({
        table: "agency", entityId: agency.id, op: "update",
        data: agency as unknown as Record<string, unknown>,
        at: new Date().toISOString(),
      });
    }
    const cursor = new Date().toISOString();
    return NextResponse.json({ cursor, changes, full: !!full });
  } catch (e) {
    console.error("[sync/pull]", e);
    return NextResponse.json({ error: "Erreur de synchronisation" }, { status: 500 });
  }
}
