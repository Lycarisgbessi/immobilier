import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { optionalEnum, bounded, boundedRequired } from "@/lib/validate";
import { OWNER_TYPES } from "@/lib/constants";

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

export async function GET() {
  try {
    // Le registre des propriétaires est réservé au personnel
    const guard = await requireStaff();
    if (guard) return guard;
    const agencyId = await getAgencyId();
    const owners = await db.owner.findMany({
      where: { agencyId },
      orderBy: { name: "asc" },
      include: { _count: { select: { properties: true } } },
    });
    return NextResponse.json({
      owners: owners.map((o) => ({
        id: o.id, name: o.name, type: o.type, email: o.email, phone: o.phone,
        address: o.address, notes: o.notes, propertyCount: o._count.properties,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const agencyId = await getAgencyId();
    const body = await req.json();
    const owner = await db.owner.create({
      data: {
        agencyId,
        name: boundedRequired(body.name, "Le nom", 200),
        type: optionalEnum(OWNER_TYPES, body.type, "Type") ?? "INDIVIDUAL",
        email: bounded(body.email, 200), phone: bounded(body.phone, 40),
        address: bounded(body.address, 300), notes: bounded(body.notes, 2000),
      },
    });
    await writeAudit(db, {
      action: "CREATE",
      entity: "Owner",
      entityId: owner.id,
      label: owner.name,
    });
    return NextResponse.json({ id: owner.id }, { status: 201 });
  } catch (e) {
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
