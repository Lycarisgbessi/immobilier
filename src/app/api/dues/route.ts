import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope } from "@/lib/agency";
import { runTemporalSync } from "@/lib/schedule";

export async function GET(req: NextRequest) {
  try {
    const { agencyId, ownerId } = await getScope();
    // Moteur temporel : les échéances passées UPCOMING basculent en LATE à la lecture
    await runTemporalSync(agencyId);
    const sp = req.nextUrl.searchParams;
    const status = sp.get("status");
    const from = sp.get("from");
    const to = sp.get("to");
    // Cloisonnement propriétaire : échéances limitées aux biens du propriétaire connecté
    const of = ownerId
      ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } }
      : {};
    const dues = await db.due.findMany({
      where: {
        agencyId,
        ...of,
        ...(status ? { status } : {}),
        ...(from || to
          ? {
              dueDate: {
                ...(from ? { gte: new Date(from) } : {}),
                ...(to ? { lte: new Date(to) } : {}),
              },
            }
          : {}),
      },
      orderBy: { dueDate: "desc" },
      include: {
        lease: {
          select: {
            property: { select: { name: true } },
            tenant: { select: { name: true } },
          },
        },
      },
    });
    return NextResponse.json({
      dues: dues.map((d) => ({
        id: d.id, leaseId: d.leaseId, propertyId: d.propertyId,
        propertyName: d.lease?.property?.name ?? null,
        tenantId: d.tenantId, tenantName: d.lease?.tenant?.name ?? null,
        dueDate: d.dueDate, amount: d.amount, paidAmount: d.paidAmount, status: d.status,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}
