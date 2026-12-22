import { NextRequest, NextResponse } from "next/server";
import { randomBytes, scryptSync } from "crypto";
import { db } from "@/lib/db";
import { PLANS, TRIAL_DAYS } from "@/lib/plans";
import { writeAudit } from "@/lib/audit";

/**
 * Self-signup d'une agence (SaaS hébergé) — endpoint public.
 * Crée : agence en essai gratuit (TRIAL, 14 j, plan FREE) + compte ADMIN.
 * Vérifications : email libre, mot de passe ≥ 8, nom d'agence requis.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const agencyName = String(body.agencyName ?? "").trim().slice(0, 200);
    const email = String(body.email ?? "").toLowerCase().trim();
    const password = String(body.password ?? "");
    const contactName = String(body.contactName ?? "").trim().slice(0, 200);

    if (!agencyName) return NextResponse.json({ error: "Le nom de l'agence est requis" }, { status: 400 });
    if (!email || !email.includes("@")) return NextResponse.json({ error: "Email invalide" }, { status: 400 });
    if (password.length < 8) return NextResponse.json({ error: "Le mot de passe doit contenir au moins 8 caractères" }, { status: 400 });

    const existing = await db.user.findUnique({ where: { email } });
    if (existing) return NextResponse.json({ error: "Cet email est déjà utilisé sur la plateforme" }, { status: 409 });

    const hash = (() => {
      const salt = randomBytes(16).toString("hex");
      return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
    })();

    const free = PLANS.FREE;
    const result = await db.$transaction(async (tx) => {
      const agency = await tx.agency.create({
        data: {
          name: agencyName,
          monogram: agencyName.slice(0, 2).toUpperCase(),
          email,
          currency: "GNF",
          status: "TRIAL",
          plan: "FREE",
          maxProperties: free.maxProperties,
          maxUsers: free.maxUsers,
          trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 864e5),
          lastLoginAt: new Date(),
        },
      });
      const user = await tx.user.create({
        data: {
          agencyId: agency.id,
          name: contactName || agencyName,
          email,
          role: "ADMIN",
          password: hash,
        },
      });
      return { agency, user };
    });

    await writeAudit(db, {
      action: "CREATE",
      entity: "Agency",
      entityId: result.agency.id,
      label: `Inscription SaaS — ${agencyName} (${email})`,
    });

    return NextResponse.json(
      {
        ok: true,
        agency: { id: result.agency.id, name: result.agency.name, trialEndsAt: result.agency.trialEndsAt },
        user: { id: result.user.id, email: result.user.email },
      },
      { status: 201 }
    );
  } catch (e) {
    console.error("[saas/signup]", e);
    return NextResponse.json({ error: "Erreur d'inscription" }, { status: 500 });
  }
}
