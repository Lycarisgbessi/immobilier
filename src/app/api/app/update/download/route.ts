import { NextResponse } from "next/server";
import { getSessionUser, isAdmin } from "@/lib/auth";
import { downloadUpdate } from "@/lib/updater";

/** Télécharge le bundle de mise à jour et le met en attente (admin). */
export async function POST() {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isAdmin(user.role)) {
      return NextResponse.json({ error: "Action réservée aux administrateurs" }, { status: 403 });
    }
    const result = await downloadUpdate();
    return NextResponse.json(result, { status: result.ok ? 200 : 502 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ ok: false, error: "Erreur de téléchargement" }, { status: 500 });
  }
}
