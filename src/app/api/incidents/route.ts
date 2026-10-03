import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getScope } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

const SEVERITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"];

/** Interventions / incidents — cloisonnées au périmètre propriétaire le cas échéant. */
export async function GET(req: NextRequest) {
  try {
    const { agencyId, ownerId } = await getScope();
    const sp = req.nextUrl.searchParams;
    const status = sp.get("status");
    const propertyId = sp.get("propertyId");

    const ownerFilter = ownerId
      ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } }
      : {};
    const incidents = await db.incident.findMany({
      where: {
        agencyId,
        ...(status ? { status } : {}),
        ...(propertyId ? { propertyId } : {}),
        ...ownerFilter,
      },
      orderBy: [{ status: "asc" }, { reportedAt: "desc" }],
      include: {
        property: { select: { name: true, ownerId: true, parent: { select: { ownerId: true } } } },
        lease: { select: { tenant: { select: { name: true } } } },
      },
    });
    return NextResponse.json({
      incidents: incidents.map((i) => ({
        id: i.id, propertyId: i.propertyId, propertyName: i.property?.name ?? null,
        leaseId: i.leaseId, tenantName: i.lease?.tenant?.name ?? null,
        title: i.title, description: i.description, severity: i.severity,
        status: i.status, reportedAt: i.reportedAt.toISOString(),
        resolvedAt: i.resolvedAt?.toISOString() ?? null,
        cost: i.cost, chargeId: i.chargeId, createdAt: i.createdAt.toISOString(),
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement des interventions" }, { status: 500 });
  }
}

/** Déclare une intervention / incident (personnel uniquement). */
export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isStaff(user.role)) {
      return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
    }
    const { agencyId } = await getScope();
    const body = await req.json();
    const title = String(body.title ?? "").trim();
    if (!title) return NextResponse.json({ error: "Intitulé requis" }, { status: 400 });

    const propertyId = body.propertyId ? String(body.propertyId) : null;
    if (propertyId) {
      const property = await db.property.findFirst({ where: { id: propertyId, agencyId } });
      if (!property) return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });
    }
    const leaseId = body.leaseId ? String(body.leaseId) : null;
    if (leaseId) {
      const lease = await db.lease.findFirst({ where: { id: leaseId, agencyId } });
      if (!lease) return NextResponse.json({ error: "Bail introuvable" }, { status: 404 });
    }
    const severity = SEVERITIES.includes(body.severity) ? body.severity : "MEDIUM";
    const reportedAt = body.reportedAt ? new Date(body.reportedAt) : new Date();
    if (!Number.isFinite(reportedAt.getTime())) {
      return NextResponse.json({ error: "Date invalide" }, { status: 400 });
    }

    const incident = await db.incident.create({
      data: {
        agencyId, propertyId, leaseId, title: title.slice(0, 160),
        description: typeof body.description === "string" && body.description.trim()
          ? body.description.trim().slice(0, 2000) : null,
        severity, reportedAt,
      },
    });
    await writeAudit(db, {
      action: "CREATE",
      entity: "Incident",
      entityId: incident.id,
      label: incident.title,
      details: { severity, propertyId },
    });
    return NextResponse.json({ id: incident.id }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de création de l'intervention" }, { status: 500 });
  }
}
