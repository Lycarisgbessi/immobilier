import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";

export async function POST(req: NextRequest) {
  try {
    const { email, password } = await req.json();
    await getAgencyId();
    const user = await db.user.findUnique({ where: { email: String(email ?? "").toLowerCase().trim() } });
    if (!user || !user.active) {
      return NextResponse.json({ error: "Identifiants inconnus." }, { status: 401 });
    }
    if (String(password ?? "") !== "demo2026") {
      return NextResponse.json({ error: "Mot de passe incorrect (démo : demo2026)." }, { status: 401 });
    }
    const res = NextResponse.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    });
    res.cookies.set("dm_uid", user.id, {
      httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30,
    });
    return res;
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de connexion" }, { status: 500 });
  }
}
