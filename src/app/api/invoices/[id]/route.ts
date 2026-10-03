import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { getCurrentUser } from "@/lib/agency";
import type { InvoiceTax, InvoiceLine } from "@/lib/types";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const agencyId = await getAgencyId();
    const inv = await db.invoice.findFirst({
      where: { id, agencyId },
      include: {
        lease: { select: { tenant: { select: { name: true } } } },
        property: { select: { name: true } },
      },
    });
    if (!inv) return NextResponse.json({ error: "Facture introuvable" }, { status: 404 });
    return NextResponse.json({
      invoice: {
        id: inv.id, number: inv.number, type: inv.type, leaseId: inv.leaseId,
        tenantId: inv.tenantId, tenantName: inv.lease?.tenant?.name ?? inv.clientName,
        propertyId: inv.propertyId, propertyName: inv.property?.name ?? null,
        date: inv.date, periodLabel: inv.periodLabel, status: inv.status,
        subtotal: inv.subtotal, taxes: JSON.parse(inv.taxesJson ?? "[]") as InvoiceTax[],
        total: inv.total, currency: inv.currency, clientName: inv.clientName,
        clientInfo: inv.clientInfo, notes: inv.notes,
        lines: JSON.parse(inv.linesJson) as InvoiceLine[],
        paymentId: inv.paymentId,
      },
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const agencyId = await getAgencyId();
    const body = await req.json();
    if (body.status) {
      await db.invoice.updateMany({ where: { id, agencyId }, data: { status: body.status } });
      const user = await getCurrentUser();
      // Journal d'audit (trace serveur en démo)
      console.log(`[audit] facture ${id} → ${body.status} par ${user?.name ?? "système"}`);
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}
