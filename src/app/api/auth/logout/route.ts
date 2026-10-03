import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { writeAudit } from "@/lib/audit";

/** Déconnexion — journal d'audit écrit avant l'effacement du cookie. */
export async function POST() {
  await writeAudit(db, { action: "LOGOUT", entity: "User" });
  const res = NextResponse.json({ ok: true });
  res.cookies.set("dm_uid", "", { httpOnly: true, path: "/", maxAge: 0 });
  return res;
}
