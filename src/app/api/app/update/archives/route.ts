import { NextResponse } from "next/server";
import { getSessionUser, isAdmin } from "@/lib/auth";
import { listRollbacks } from "@/lib/updater";

/** Versions archivées disponibles pour rollback (admin). */
export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isAdmin(user.role)) {
      return NextResponse.json({ error: "Action réservée aux administrateurs" }, { status: 403 });
    }
    return NextResponse.json({ archives: await listRollbacks() });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}
