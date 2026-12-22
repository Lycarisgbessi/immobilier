import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { PLANS } from "@/lib/plans";

/** Liste hébergée des agences + usage — SUPERADMIN plateforme uniquement. */
export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user || user.role !== "SUPERADMIN") {
      return NextResponse.json({ error: "Réservé au super-administrateur de la plateforme" }, { status: 403 });
    }
    const agencies = await db.agency.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        _count: { select: { properties: true, users: true } },
        users: { where: { role: { in: ["ADMIN", "SUPERADMIN"] } }, select: { name: true, email: true }, take: 1 },
      },
    });
    return NextResponse.json({
      agencies: agencies.map((a) => ({
        id: a.id,
        name: a.name,
        status: a.status,
        plan: a.plan,
        maxProperties: a.maxProperties,
        maxUsers: a.maxUsers,
        trialEndsAt: a.trialEndsAt,
        lastLoginAt: a.lastLoginAt,
        propertyCount: a._count.properties,
        userCount: a._count.users,
        contact: a.users[0] ? { name: a.users[0].name, email: a.users[0].email } : null,
        createdAt: a.createdAt,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

/** Actions hébergement : {agencyId, action:"suspend"|"reactivate"|"setPlan", plan?} */
export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user || user.role !== "SUPERADMIN") {
      return NextResponse.json({ error: "Réservé au super-administrateur de la plateforme" }, { status: 403 });
    }
    const body = await req.json();
    const agencyId = String(body.agencyId ?? "");
    const action = String(body.action ?? "");
    const agency = await db.agency.findUnique({ where: { id: agencyId } });
    if (!agency) return NextResponse.json({ error: "Agence introuvable" }, { status: 404 });

    if (action === "suspend") {
      await db.agency.update({ where: { id: agencyId }, data: { status: "SUSPENDED" } });
    } else if (action === "reactivate") {
      await db.agency.update({ where: { id: agencyId }, data: { status: "ACTIVE" } });
    } else if (action === "setPlan") {
      const plan = String(body.plan ?? "FREE");
      if (!PLANS[plan]) return NextResponse.json({ error: "Plan inconnu" }, { status: 400 });
      const limits = PLANS[plan];
      await db.agency.update({
        where: { id: agencyId },
        data: {
          plan,
          maxProperties: limits.maxProperties,
          maxUsers: limits.maxUsers,
          status: agency.status === "TRIAL" ? "ACTIVE" : agency.status,
          trialEndsAt: plan !== "FREE" ? null : agency.trialEndsAt,
        },
      });
    } else {
      return NextResponse.json({ error: "Action inconnue" }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur d'action" }, { status: 500 });
  }
}
