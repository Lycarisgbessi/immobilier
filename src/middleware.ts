import { NextRequest, NextResponse } from "next/server";

/**
 * Barrière de session : toute route API exige le cookie de session,
 * sauf les endpoints publics (connexion, amorçage du jeu de démo).
 * La vérification fine (utilisateur actif, rôle, périmètre) se fait
 * dans les routes via lib/auth.ts et lib/agency.ts.
 */
const PUBLIC_API = ["/api/auth/login", "/api/bootstrap", "/api/auth/forgot", "/api/auth/reset"];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (!pathname.startsWith("/api/")) return NextResponse.next();
  if (PUBLIC_API.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return NextResponse.next();
  }
  const uid = req.cookies.get("dm_uid")?.value;
  if (!uid) {
    return NextResponse.json({ error: "Session requise" }, { status: 401 });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
