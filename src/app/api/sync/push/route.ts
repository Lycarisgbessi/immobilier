import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { db } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { PLANS } from "@/lib/plans";

/**
 * PUSH serveur : applique un lot de changeLogs du client.
 * LWW : la ligne serveur n'est écrasée que si l'horodatage client est plus récent.
 * Tombstones : marquage deletedAt (purge serveur après 30 j).
 * Refuse si l'agence est suspendue / essai expiré sans licence (consultation seule).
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
      const at = new Date(String(c.at ?? Date.now()));
      // Pseudo-table « agency » : réintégration du compteur de numérotation
      // (factures/quittances émises hors ligne). MONOTONE — on garde le max,
      // jamais de retour arrière ; tout le reste de la ligne agence est ignoré.
      if (table === "agency") {
        const counter = Number((typeof c.data === "object" && c.data ? (c.data as Record<string, unknown>).invoiceCounter : NaN));
        if (op === "update" && Number.isFinite(counter) && counter > agency.invoiceCounter) {
          await db.agency.update({
            where: { id: payload.agencyId },
            data: { invoiceCounter: Math.ceil(counter) },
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

      // Quota biens racines sur création
      if (table === "property" && !existing && !data.parentId && payload.role !== "SUPERADMIN") {
        const count = await db.property.count({ where: { agencyId: payload.agencyId, parentId: null } });
        if (count >= agency.maxProperties) { rejected++; continue; }
      }

      const clean = JSON.parse(
        JSON.stringify(data, (k, v) => (k === "id" || k === "agencyId" ? undefined : v)),
      );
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
