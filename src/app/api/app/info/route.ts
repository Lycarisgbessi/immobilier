import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUser, isStaff } from "@/lib/auth";
import { APP_VERSION, APP_EDITION } from "@/lib/app-version";
import { readLastCheck, readPendingUpdate } from "@/lib/updater";

/** Informations d'application — version, édition, état des mises à jour (staff). */
export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isStaff(user.role)) {
      return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
    }
    const [lastCheck, pending, agency] = await Promise.all([
      readLastCheck(),
      readPendingUpdate(),
      db.agency.findFirst({ select: { name: true } }),
    ]);
    return NextResponse.json({
      version: APP_VERSION,
      edition: APP_EDITION,
      agencyName: agency?.name ?? null,
      lastCheck,
      pending: pending
        ? { version: pending.version, downloadedAt: pending.downloadedAt, restartRequested: pending.restartRequested }
        : null,
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}
