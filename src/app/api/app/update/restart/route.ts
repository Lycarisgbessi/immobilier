import fs from "fs/promises";
import path from "path";
import { NextResponse } from "next/server";
import { getSessionUser, isAdmin } from "@/lib/auth";
import { UPDATES_DIR, readPendingUpdate } from "@/lib/updater";

/**
 * « Redémarrer et appliquer » (admin) : marque l'update en attente comme prêt,
 * puis arrête le serveur. Le lanceur Windows relance le process — prestart.cjs
 * constate pending.json, remplace les fichiers, rejoue le schéma SQLite et
 * redémarre. Les données (SQLite dans %APPDATA%) ne sont jamais touchées.
 */
export async function POST() {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isAdmin(user.role)) {
      return NextResponse.json({ error: "Action réservée aux administrateurs" }, { status: 403 });
    }
    const pending = await readPendingUpdate();
    if (!pending) {
      return NextResponse.json(
        { error: "Aucune mise à jour téléchargée — téléchargez d'abord le bundle." },
        { status: 409 }
      );
    }
    await fs.writeFile(
      path.join(UPDATES_DIR, "pending.json"),
      JSON.stringify({ ...pending, restartRequested: true }, null, 2),
      "utf8"
    );
    // Laisse le temps à la réponse de partir, puis le lanceur reprend la main.
    setTimeout(() => process.exit(0), 1500);
    return NextResponse.json({ ok: true, message: "Redémarrage programmé — l'application va se relancer." });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ ok: false, error: "Erreur de redémarrage" }, { status: 500 });
  }
}
