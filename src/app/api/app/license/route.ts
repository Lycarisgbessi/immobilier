import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { licenseStatus, activateLicense, setUserCount, licensingActive, GRACE_DAYS, currentInstallId } from "@/lib/licensing";
import { UPDATE_SERVER_URL } from "@/lib/updater";

/**
 * État de licence — accessible MÊME verrouillé (écran d'activation).
 * En édition cloud/dev : { enabled: false } → aucun verrou.
 */
export async function GET() {
  try {
    const st = await licenseStatus();
    if (st.enabled) {
      // Compte d'utilisateurs remonté au prochain heartbeat (télémétrie éditeur)
      try {
        const n = await db.user.count();
        setUserCount(n);
      } catch { /* base pas encore prête */ }
    }
    return NextResponse.json({
      ...st,
      graceDays: GRACE_DAYS,
      installId: licensingActive() ? currentInstallId() : null,
      vendorConfigured: !!UPDATE_SERVER_URL,
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ enabled: true, state: "locked", error: "Erreur de lecture de la licence" }, { status: 500 });
  }
}

/** Activation (écran initial) — contacte l'éditeur, vérifie et persiste la licence signée. */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const result = await activateLicense({
      key: String(body.key ?? ""),
      agencyName: String(body.agencyName ?? "").trim(),
      contactName: body.contactName ? String(body.contactName) : undefined,
      contactPhone: body.contactPhone ? String(body.contactPhone) : undefined,
      contactEmail: body.contactEmail ? String(body.contactEmail) : undefined,
    });
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 403 });
    }
    const st = await licenseStatus();
    return NextResponse.json({ ok: true, state: st.state });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ ok: false, error: "Erreur d'activation" }, { status: 500 });
  }
}
