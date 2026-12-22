import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

/**
 * Réinitialisation effective du mot de passe avec le code reçu de l'agence
 * (endpoint public). Le code est à usage unique et expire après 30 minutes.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const token = String(body.token ?? "").trim();
    const password = String(body.password ?? "");
    if (!token) return NextResponse.json({ error: "Code requis" }, { status: 400 });
    if (password.length < 6) {
      return NextResponse.json({ error: "Le mot de passe doit contenir au moins 6 caractères" }, { status: 400 });
    }

    const reset = await db.passwordReset.findUnique({ where: { token }, include: { user: true } });
    if (!reset || reset.usedAt) {
      return NextResponse.json({ error: "Code invalide ou déjà utilisé" }, { status: 400 });
    }
    if (reset.expiresAt < new Date()) {
      return NextResponse.json({ error: "Code expiré — demandez-en un nouveau" }, { status: 400 });
    }
    if (!reset.user.active) {
      return NextResponse.json({ error: "Compte désactivé" }, { status: 403 });
    }

    await db.$transaction([
      db.user.update({
        where: { id: reset.userId },
        data: { password: hashPassword(password), sessionVersion: { increment: 1 } },
      }),
      db.passwordReset.update({ where: { id: reset.id }, data: { usedAt: new Date() } }),
    ]);
    // sessionVersion++ : les sessions ouvertes avant la réinitialisation sont révoquées.
    await writeAudit(db, {
      action: "UPDATE",
      entity: "User",
      entityId: reset.userId,
      label: `Mot de passe réinitialisé via code (${reset.user.email})`,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de réinitialisation" }, { status: 500 });
  }
}
