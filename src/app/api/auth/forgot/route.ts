import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { writeAudit } from "@/lib/audit";

/**
 * Demande de réinitialisation de mot de passe (endpoint public).
 * Sans service e-mail, le code à usage unique (30 min) est affiché à
 * l'agence dans Paramètres → Sécurité pour le transmettre au demandeur
 * (téléphone / WhatsApp). Réponse générique pour ne pas révéler
 * l'existence d'un compte ; anti-spam : 1 demande active par compte.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = String(body.email ?? "").trim().toLowerCase();
    if (!email) {
      return NextResponse.json({ error: "Adresse e-mail requise" }, { status: 400 });
    }

    const user = await db.user.findUnique({ where: { email } });
    if (user && user.active) {
      // Anti-spam : une demande non expirée de moins d'une minute → pas de nouveau code
      const recent = await db.passwordReset.findFirst({
        where: {
          userId: user.id, usedAt: null, expiresAt: { gt: new Date() },
          createdAt: { gt: new Date(Date.now() - 60_000) },
        },
      });
      if (!recent) {
        const token = randomBytes(16).toString("hex");
        await db.$transaction([
          db.passwordReset.deleteMany({ where: { userId: user.id, usedAt: null } }),
          db.passwordReset.create({
            data: {
              agencyId: user.agencyId, userId: user.id, token,
              expiresAt: new Date(Date.now() + 30 * 60_000),
            },
          }),
        ]);
        await writeAudit(db, {
          action: "STATUS",
          entity: "User",
          entityId: user.id,
          label: `Demande de réinitialisation de mot de passe (${user.email})`,
        });
      }
    }
    return NextResponse.json({
      ok: true,
      message:
        "Si un compte existe pour cette adresse, un code de réinitialisation a été généré. " +
        "Contactez votre agence pour le recevoir, puis utilisez « J'ai un code » sur l'écran de connexion.",
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de traitement" }, { status: 500 });
  }
}
