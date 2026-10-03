import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope } from "@/lib/agency";
import { getSessionUser, isAdmin, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { computeAllMetrics, toPublicMetrics } from "@/lib/calc";
import type { Prisma } from "@prisma/client";

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

async function requireAdmin(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isAdmin(user.role)) {
    return NextResponse.json({ error: "Action réservée aux administrateurs" }, { status: 403 });
  }
  return null;
}

export async function GET() {
  try {
    // Cloisonnement : un OWNER ne voit que les biens de son périmètre
    const { agencyId, ownerId } = await getScope();
    const [properties, owners, bundle] = await Promise.all([
      db.property.findMany({
        where: {
          agencyId,
          // Biens possédés + unités rattachées à un bien possédé
          ...(ownerId ? { OR: [{ ownerId }, { parent: { ownerId } }] } : {}),
        },
        orderBy: { createdAt: "asc" },
      }),
      db.owner.findMany({ where: { agencyId } }),
      computeAllMetrics(agencyId),
    ]);
    const ownerNames = new Map(owners.map((o) => [o.id, o.name]));
    const now = new Date();

    const items = properties.map((p) => {
      const m = bundle.metrics.get(p.id)!;
      const lease = bundle.activeLeases.get(p.id) ?? null;
      return {
        id: p.id,
        parentId: p.parentId,
        name: p.name,
        reference: p.reference,
        type: p.type,
        customType: p.customType,
        address: p.address,
        city: p.city,
        areaSqm: p.areaSqm,
        rooms: p.rooms,
        level: p.level,
        description: p.description,
        photoUrl: p.photoUrl,
        purpose: p.purpose,
        status: p.status,
        acquisitionMode: p.acquisitionMode,
        targetRent: p.targetRent,
        ownerName: p.ownerId ? ownerNames.get(p.ownerId) ?? null : null,
        createdAt: p.createdAt.toISOString(),
        metrics: toPublicMetrics(m),
        activeLease: lease,
      };
    });

    return NextResponse.json({ properties: items, generatedAt: now.toISOString() });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement des biens" }, { status: 500 });
  }
}

interface BulkSpec {
  levels: number;
  perLevel: number;
  prefix?: string;
  targetRent?: number;
  type?: string;
  areaSqm?: number;
}

export async function POST(req: NextRequest) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const agencyId = await getAgencyId();
    const body = await req.json();

    if (body.bulk && body.parentId) {
      // Création en masse : N étages × M unités
      const bulk: BulkSpec = body.bulk;
      const levels = Math.max(1, Math.min(60, Number(bulk.levels) || 1));
      const perLevel = Math.max(1, Math.min(20, Number(bulk.perLevel) || 1));
      const prefix = String(bulk.prefix ?? "Appartement");
      const parent = await db.property.findFirst({
        where: { id: body.parentId, agencyId },
      });
      if (!parent) return NextResponse.json({ error: "Bien parent introuvable" }, { status: 404 });

      const created: Prisma.PropertyCreateManyInput[] = [];
      for (let level = 1; level <= levels; level++) {
        for (let i = 0; i < perLevel; i++) {
          const letter = String.fromCharCode(65 + i);
          const suffix = perLevel > 1 ? `${level}${letter}` : `${level}`;
          created.push({
            agencyId,
            parentId: parent.id,
            // Les unités héritent du propriétaire du bien parent (cloisonnement)
            ownerId: parent.ownerId,
            name: `${prefix} ${suffix}`,
            reference: parent.reference ? `${parent.reference}-${suffix}` : null,
            type: bulk.type ?? "APARTMENT",
            areaSqm: bulk.areaSqm ?? null,
            level,
            purpose: "RENTAL",
            status: "AVAILABLE",
            targetRent: bulk.targetRent ?? null,
          });
        }
      }
      const res = await db.property.createMany({ data: created });
      await writeAudit(db, {
        action: "CREATE",
        entity: "Property",
        entityId: parent.id,
        label: `${parent.name} — ${res.count} unité(s) en masse`,
      });
      return NextResponse.json({ created: res.count }, { status: 201 });
    }

    const data: Record<string, unknown> = {
      agencyId,
      name: String(body.name ?? "").trim(),
      type: body.type ?? "APARTMENT",
    };
    if (!data.name) return NextResponse.json({ error: "Le nom est requis" }, { status: 400 });

    const optionalFields = [
      "reference", "customType", "address", "city", "description", "photoUrl",
      "purpose", "status", "acquisitionMode",
    ];
    for (const f of optionalFields) {
      if (body[f] !== undefined && body[f] !== null && body[f] !== "") data[f] = body[f];
    }
    for (const f of ["areaSqm", "rooms", "level", "gpsLat", "gpsLng", "targetRent", "currentValue"]) {
      if (body[f] !== undefined && body[f] !== null && body[f] !== "") {
        const n = Number(body[f]);
        if (!Number.isFinite(n)) {
          return NextResponse.json({ error: `Valeur numérique invalide : ${f}` }, { status: 400 });
        }
        data[f] = n;
      }
    }
    if (body.ownerId) data.ownerId = body.ownerId;

    const property = await db.property.create({ data: data as never });
    await writeAudit(db, {
      action: "CREATE",
      entity: "Property",
      entityId: property.id,
      label: String(data.name ?? "Bien"),
      details: { type: data.type },
    });
    return NextResponse.json({ id: property.id }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
