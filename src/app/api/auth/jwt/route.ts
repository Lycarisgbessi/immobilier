import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { verifyPassword, equalizeLoginTiming, hashPassword } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

/**
 * Auth JWT pour l'édition Bureau offline-first :
 * vérifie les identifiants (scrypt), signe un JWT HS256
 * { sub, agencyId (tenant), role } — secret uniquement en env serveur.
 * L'agence doit être ACTIVE ou TRIAL non expirée (sinon 423).
 */
const JWT_SECRET = process.env.JWT_SECRET || "";
const JWT_TTL_S = 30 * 86400;

function b64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function signJwt(payload: Record<string, unknown>): string {
  const header = b64url(Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + JWT_TTL_S })));
  const sig = b64url(crypto.createHmac("sha256", JWT_SECRET).update(`${header}.${body}`).digest());
  return `${header}.${body}.${sig}`;
}

export async function POST(req: NextRequest) {
  try {
    if (!JWT_SECRET) {
      return NextResponse.json({ error: "JWT_SECRET non configuré sur le serveur" }, { status: 500 });
    }
    const { email, password } = await req.json();
    const normalized = String(email ?? "").toLowerCase().trim();
    const plain = String(password ?? "");
    await getAgencyId(); // amorçage du jeu de démo si base vide
    const user = await db.user.findUnique({ where: { email: normalized } });
    if (!user) {
      equalizeLoginTiming(plain);
      return NextResponse.json({ error: "Identifiants invalides" }, { status: 401 });
    }
    const check = verifyPassword(plain, user.password);
    if (check === "fail") {
      return NextResponse.json({ error: "Identifiants invalides" }, { status: 401 });
    }
    if (!user.active) {
      return NextResponse.json({ error: "Compte désactivé" }, { status: 403 });
    }
    if (check === "legacy") {
      await db.user.update({ where: { id: user.id }, data: { password: hashPassword(plain) } });
    }

    // Garde SaaS : agence suspendue ou essai expiré → 423
    const agency = await db.agency.findUnique({
      where: { id: user.agencyId },
      select: { status: true, trialEndsAt: true },
    });
    if (agency && user.role !== "SUPERADMIN") {
      if (agency.status === "SUSPENDED") {
        return NextResponse.json(
          { error: "Ce compte est suspendu — contactez votre éditeur.", code: "SUSPENDED" },
          { status: 423 }
        );
      }
      if (agency.status === "TRIAL" && agency.trialEndsAt && agency.trialEndsAt.getTime() < Date.now()) {
        return NextResponse.json(
          { error: "Votre période d'essai est terminée — souscrivez un plan pour continuer.", code: "TRIAL_EXPIRED" },
          { status: 423 }
        );
      }
    }

    await db.agency
      .update({ where: { id: user.agencyId }, data: { lastLoginAt: new Date() } })
      .catch(() => {});
    await writeAudit(db, { action: "LOGIN", entity: "User", entityId: user.id, label: user.email });

    const token = signJwt({ sub: user.id, agencyId: user.agencyId, role: user.role });
    return NextResponse.json({
      token,
      user: { id: user.id, name: user.name, email: user.email, role: user.role, agencyId: user.agencyId },
    });
  } catch (e) {
    console.error("[auth/jwt]", e);
    return NextResponse.json({ error: "Erreur de connexion" }, { status: 500 });
  }
}
