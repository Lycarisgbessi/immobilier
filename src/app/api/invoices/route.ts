import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import type { InvoiceTax, InvoiceLine } from "@/lib/types";

export async function GET() {
  try {
    const agencyId = await getAgencyId();
    const invoices = await db.invoice.findMany({
      where: { agencyId },
      orderBy: { date: "desc" },
      include: {
        lease: { select: { tenant: { select: { name: true } } } },
        property: { select: { name: true } },
      },
    });
    return NextResponse.json({
      invoices: invoices.map((inv) => ({
        id: inv.id, number: inv.number, type: inv.type, leaseId: inv.leaseId,
        tenantId: inv.tenantId, tenantName: inv.lease?.tenant?.name ?? inv.clientName,
        propertyId: inv.propertyId, propertyName: inv.property?.name ?? null,
        date: inv.date, periodLabel: inv.periodLabel, status: inv.status,
        subtotal: inv.subtotal,
        taxes: JSON.parse(inv.taxesJson ?? "[]") as InvoiceTax[],
        total: inv.total, currency: inv.currency, clientName: inv.clientName,
        clientInfo: inv.clientInfo, notes: inv.notes,
        lines: JSON.parse(inv.linesJson) as InvoiceLine[],
        paymentId: inv.paymentId,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

/** Facture manuelle : proforma, avoir, refacturation de charges */
export async function POST(req: NextRequest) {
  try {
    const agencyId = await getAgencyId();
    const body = await req.json();
    const lines: InvoiceLine[] = (body.lines ?? []).map((l: InvoiceLine) => ({
      label: String(l.label ?? ""), qty: l.qty ?? 1, unitPrice: Number(l.unitPrice ?? 0),
      amount: Number(l.amount ?? (l.qty ?? 1) * (l.unitPrice ?? 0)),
    }));
    if (!lines.length) return NextResponse.json({ error: "Au moins une ligne est requise" }, { status: 400 });
    const subtotal = lines.reduce((s, l) => s + l.amount, 0);
    const activeTaxes = await db.tax.findMany({ where: { agencyId, active: true, appliesTo: { in: ["ALL", body.type === "CHARGES" ? "CHARGES" : "RENT"] } } });
    const taxes: InvoiceTax[] = activeTaxes.map((t) => ({
      name: t.name, rate: t.rate, amount: Math.round((subtotal * t.rate) / 100),
    }));
    const total = subtotal + taxes.reduce((s, t) => s + t.amount, 0);
    const invoice = await db.invoice.create({
      data: {
        agencyId,
        number: "TMP",
        type: body.type || "PROFORMA",
        leaseId: body.leaseId || null, tenantId: body.tenantId || null,
        propertyId: body.propertyId || null,
        date: body.date ? new Date(body.date) : new Date(),
        periodLabel: body.periodLabel || null,
        status: body.type === "PROFORMA" ? "DRAFT" : "ISSUED",
        subtotal, taxesJson: JSON.stringify(taxes), total,
        currency: body.currency || "GNF",
        clientName: body.clientName || null, clientInfo: body.clientInfo || null,
        notes: body.notes || null,
        linesJson: JSON.stringify(lines),
      },
    });
    // numérotation séquentielle
    const { nextInvoiceNumber } = await import("@/lib/invoice");
    const number = await nextInvoiceNumber(db, agencyId, body.type || "PROFORMA");
    await db.invoice.update({ where: { id: invoice.id }, data: { number } });
    return NextResponse.json({ id: invoice.id, number }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
