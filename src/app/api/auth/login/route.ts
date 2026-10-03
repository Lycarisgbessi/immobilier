import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { hashPassword, verifyPassword } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

/**
 * Connexion — mot de passe vérifié via scrypt (lib/auth).
 * Migration transparente : si le mot de passe est encore stocké en clair
 * ("legacy") et qu'il est valide, il est re-hashé et persisté.
 * L'échec renvoie un 401 générique : on ne révèle pas si l'email existe.
 */
export async function POST(req: NextRequest) {
  try {
    const { email, password } = await req.json();
    await getAgencyId(); // amorçage du jeu de démo si base vide
    const user = await db.user.findUnique({
      where: { email: String(email ?? "").toLowerCase().trim() },
    });
    const check = user ? verifyPassword(String(password ?? ""), user.password) : "fail";
    if (!user || check === "fail") {
      return NextResponse.json({ error: "Identifiants invalides" }, { status: 401 });
    }
    if (!user.active) {
      return NextResponse.json({ error: "Compte désactivé" }, { status: 403 });
    }
    if (check === "legacy") {
      // Ancien mot de passe en clair valide → hashage et persistance (migration transparente)
      await db.user.update({
        where: { id: user.id },
        data: { password: hashPassword(String(password)) },
      });
    }
    const res = NextResponse.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    });
    res.cookies.set("dm_uid", user.id, {
      httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30,
    });
    await writeAudit(db, {
      action: "LOGIN", entity: "User", entityId: user.id, label: user.email,
    });
    return res;
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de connexion" }, { status: 500 });
  }
}
