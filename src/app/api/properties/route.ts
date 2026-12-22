import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope } from "@/lib/agency";
import { getSessionUser, isAdmin, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import {
  optionalEnum, bounded, boundedRequired, isSafePhotoRef,
} from "@/lib/validate";
import { computeAllMetrics, toPublicMetrics } from "@/lib/calc";
import {
  PROPERTY_TYPES, PROPERTY_STATUS, PROPERTY_PURPOSE, ACQUISITION_MODES,
} from "@/lib/constants";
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

    // ───── Quota plan SaaS (biens racines) ─────
    const agency = await db.agency.findUnique({ where: { id: agencyId }, select: { maxProperties: true } });
    if (agency && !body.bulk && !body.parentId) {
      const count = await db.property.count({ where: { agencyId, parentId: null } });
      if (count >= agency.maxProperties) {
        return NextResponse.json(
          {
            error: `Quota atteint : votre plan autorise ${agency.maxProperties} biens (${count} présents). Passez au plan supérieur ou supprimez un bien.`,
            code: "QUOTA",
          },
          { status: 403 }
        );
      }
    }

    if (body.bulk && body.parentId) {
      // Création en masse : N étages × M unités
      const bulk: BulkSpec = body.bulk;
      const levels = Math.max(1, Math.min(60, Number(bulk.levels) || 1));
      const perLevel = Math.max(1, Math.min(20, Number(bulk.perLevel) || 1));
      const prefix = bounded(bulk.prefix, 100) ?? "Appartement";
      const unitType = optionalEnum(PROPERTY_TYPES, bulk.type, "Type d'unité") ?? "APARTMENT";
      const parent = await db.property.findFirst({
        where: { id: body.parentId, agencyId },
      });
      if (!parent) throw new BusinessError("Bien parent introuvable", 404);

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
            type: unitType,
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
      name: boundedRequired(body.name, "Le nom", 200),
      type: optionalEnum(PROPERTY_TYPES, body.type, "Type de bien") ?? "APARTMENT",
    };

    const boundedFields: [string, unknown, number][] = [
      ["reference", body.reference, 100],
      ["customType", body.customType, 100],
      ["address", body.address, 300],
      ["city", body.city, 100],
      ["description", body.description, 4000],
    ];
    for (const [f, v, max] of boundedFields) {
      const val = bounded(v, max);
      if (val) data[f] = val;
    }
    const purpose = optionalEnum(PROPERTY_PURPOSE, body.purpose, "Destination");
    if (purpose) data.purpose = purpose;
    const status = optionalEnum(PROPERTY_STATUS, body.status, "Statut");
    if (status) data.status = status;
    const acquisitionMode = optionalEnum(ACQUISITION_MODES, body.acquisitionMode, "Mode d'acquisition");
    if (acquisitionMode) data.acquisitionMode = acquisitionMode;
    if (body.photoUrl !== undefined && body.photoUrl !== null && body.photoUrl !== "") {
      if (!isSafePhotoRef(body.photoUrl)) {
        throw new BusinessError("Photo invalide (chemin local ou image png/jpeg/webp/gif attendu)");
      }
      data.photoUrl = body.photoUrl;
    }
    for (const f of ["areaSqm", "rooms", "level", "gpsLat", "gpsLng", "targetRent", "currentValue"]) {
      if (body[f] !== undefined && body[f] !== null && body[f] !== "") {
        const n = Number(body[f]);
        if (!Number.isFinite(n)) {
          throw new BusinessError(`Valeur numérique invalide : ${f}`);
        }
        data[f] = n;
      }
    }
    if (body.ownerId) {
      // Propriétaire vérifié dans l'agence (sinon FK violée → 500)
      const owner = await db.owner.findFirst({
        where: { id: String(body.ownerId), agencyId },
        select: { id: true },
      });
      if (!owner) throw new BusinessError("Propriétaire introuvable dans cette agence", 400);
      data.ownerId = owner.id;
    }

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
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
