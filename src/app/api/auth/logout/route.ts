import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

/** Déconnexion — journal d'audit écrit avant l'effacement du cookie. */
export async function POST() {
  await writeAudit(db, { action: "LOGOUT", entity: "User" });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", sessionCookieOptions(0));
  return res;
}
