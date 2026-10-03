import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/agency";
import { isAdmin, isStaff } from "@/lib/auth";

/** Session courante — enrichie du périmètre (ownerId) et des droits (isAdmin/isStaff) pour l'UI. */
export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ user: null });
    return NextResponse.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        ownerId: user.ownerId ?? null,
        isAdmin: isAdmin(user.role),
        isStaff: isStaff(user.role),
      },
    });
  } catch {
    return NextResponse.json({ user: null });
  }
}
