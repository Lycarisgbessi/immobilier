import { NextRequest, NextResponse } from "next/server";
import { getSessionUser, isAdmin } from "@/lib/auth";
import { prepareRollback } from "@/lib/updater";

/** Prépare un ROLLBACK vers une version archivée (admin) — puis « Redémarrer et appliquer ». */
export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isAdmin(user.role)) {
      return NextResponse.json({ error: "Action réservée aux administrateurs" }, { status: 403 });
    }
    const body = await req.json();
    const version = String(body.version ?? "").trim();
    if (!version) return NextResponse.json({ error: "Version requise" }, { status: 400 });
    const result = await prepareRollback(version);
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: 409 });
    return NextResponse.json({ ok: true, version });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ ok: false, error: "Erreur de rollback" }, { status: 500 });
  }
}
