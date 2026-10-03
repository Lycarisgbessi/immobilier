import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { nextInvoiceNumber } from "@/lib/invoice";
import type { InvoiceTax, InvoiceLine } from "@/lib/types";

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
    const { agencyId, ownerId } = await getScope();
    // Cloisonnement propriétaire : factures limitées à ses biens
    const invoices = await db.invoice.findMany({
      where: { agencyId, ...(ownerId ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } } : {}) },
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
        refs: inv.refsJson ? safeParseRefs(inv.refsJson) : null,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

function safeParseRefs(refsJson: string): { chargeIds?: string[] } | null {
  try {
    return JSON.parse(refsJson) as { chargeIds?: string[] };
  } catch {
    return null;
  }
}

/**
 * Facture manuelle : proforma, avoir, refacturation de charges.
 * Refacturation : body.chargeIds = charges PAYÉES + rebillable à transférer —
 * une ligne par charge (« {libellé} — {date courte} »), type CHARGES par défaut,
 * refsJson mémorisant les charges refacturées.
 */
export async function POST(req: NextRequest) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const agencyId = await getAgencyId();
    const body = await req.json();

    let lines: InvoiceLine[] = [];
    let invoiceType: string;
    let propertyId: string | null = body.propertyId || null;
    let clientName = body.clientName || null;
    let clientInfo = body.clientInfo || null;
    let tenantId: string | null = body.tenantId || null;
    let chargeCount = 0;
    let rebilledChargeIds: string[] = [];

    if (Array.isArray(body.chargeIds) && body.chargeIds.length > 0) {
      // — Refacturation de charges payées rebillables —
      const charges = await db.charge.findMany({
        where: { agencyId, id: { in: body.chargeIds.map(String) }, rebillable: true, status: "PAID" },
        orderBy: { date: "asc" },
      });
      if (!charges.length) {
        return NextResponse.json(
          { error: "Aucune charge payée refacturable trouvée pour ces identifiants" },
          { status: 400 }
        );
      }
      lines = charges.map((c) => ({
        label: `${c.label} — ${new Date(c.date).toLocaleDateString("fr-FR")}`,
        amount: c.amount * (c.rate || 1),
      }));
      chargeCount = charges.length;
      rebilledChargeIds = charges.map((c) => c.id);
      invoiceType = body.type || "CHARGES";
      propertyId = charges[0].propertyId;
      // Client = locataire du bail actif sur le bien de la première charge
      const activeLease = await db.lease.findFirst({
        where: { agencyId, propertyId: charges[0].propertyId, status: "ACTIVE" },
        include: { tenant: { select: { name: true, phone: true, email: true } } },
      });
      if (activeLease?.tenant) {
        tenantId = activeLease.tenantId;
        clientName = clientName ?? activeLease.tenant.name;
        clientInfo = clientInfo ?? activeLease.tenant.phone ?? activeLease.tenant.email ?? null;
      }
    } else {
      // — Facture manuelle (lignes libres) —
      lines = (body.lines ?? []).map((l: InvoiceLine) => ({
        label: String(l.label ?? ""), qty: l.qty ?? 1, unitPrice: Number(l.unitPrice ?? 0),
        amount: Number(l.amount ?? (l.qty ?? 1) * (l.unitPrice ?? 0)),
      }));
      if (!lines.length) {
        return NextResponse.json({ error: "Au moins une ligne est requise" }, { status: 400 });
      }
      invoiceType = body.type || "PROFORMA";
    }

    const subtotal = lines.reduce((s, l) => s + l.amount, 0);
    const activeTaxes = await db.tax.findMany({
      where: {
        agencyId, active: true,
        appliesTo: { in: ["ALL", invoiceType === "CHARGES" ? "CHARGES" : "RENT"] },
      },
    });
    const taxes: InvoiceTax[] = activeTaxes.map((t) => ({
      name: t.name, rate: t.rate, amount: Math.round((subtotal * t.rate) / 100),
    }));
    const total = subtotal + taxes.reduce((s, t) => s + t.amount, 0);

    // Numérotation séquentielle et création dans une seule transaction (pas de « TMP »)
    const invoice = await db.$transaction(async (tx) => {
      const number = await nextInvoiceNumber(tx, agencyId, invoiceType);
      return tx.invoice.create({
        data: {
          agencyId,
          number,
          type: invoiceType,
          leaseId: body.leaseId || null, tenantId,
          propertyId,
          date: body.date ? new Date(body.date) : new Date(),
          periodLabel: body.periodLabel || null,
          status: invoiceType === "PROFORMA" ? "DRAFT" : "ISSUED",
          subtotal, taxesJson: JSON.stringify(taxes), total,
          currency: body.currency || "GNF",
          clientName, clientInfo,
          notes: body.notes
            || (chargeCount > 0 ? `Refacturation de ${chargeCount} charge(s) au locataire.` : null),
          linesJson: JSON.stringify(lines),
          refsJson: chargeCount > 0
            ? JSON.stringify({ chargeIds: rebilledChargeIds })
            : null,
        },
      });
    });

    await writeAudit(db, {
      action: "CREATE",
      entity: "Invoice",
      entityId: invoice.id,
      label: invoice.number,
      details: invoiceType === "CHARGES" ? { chargeCount } : { total: invoice.total },
    });

    return NextResponse.json({ id: invoice.id, number: invoice.number }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
