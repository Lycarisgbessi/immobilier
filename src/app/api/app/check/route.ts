import { NextResponse } from "next/server";
import { getSessionUser, isStaff } from "@/lib/auth";
import { checkForUpdate } from "@/lib/updater";

/** Vérifie une mise à jour auprès du serveur de l'éditeur (staff). Échoue doucement hors ligne. */
export async function POST() {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isStaff(user.role)) {
      return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
    }
    const result = await checkForUpdate();
    return NextResponse.json(result);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de vérification" }, { status: 500 });
  }
}
