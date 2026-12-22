import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { transaction } from "@/lib/treasury";
import { getAgencyId, getScope, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { optionalEnum, bounded, boundedRequired, parseFlexibleDate } from "@/lib/validate";
import { nextInvoiceNumber } from "@/lib/invoice";
import { INVOICE_TYPES, INVOICE_STATUS } from "@/lib/constants";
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
    let clientName = bounded(body.clientName, 200);
    let clientInfo = bounded(body.clientInfo, 300);
    let tenantId: string | null = body.tenantId || null;
    let chargeCount = 0;
    let rebilledChargeIds: string[] = [];

    if (Array.isArray(body.chargeIds) && body.chargeIds.length > 0) {
      // — Refacturation de charges payées rebillables —
      if (body.chargeIds.length > 100) {
        throw new BusinessError("Trop de charges sélectionnées (max 100)");
      }
      const charges = await db.charge.findMany({
        where: { agencyId, id: { in: body.chargeIds.map(String) }, rebillable: true, status: "PAID" },
        orderBy: { date: "asc" },
      });
      if (!charges.length) {
        throw new BusinessError("Aucune charge payée refacturable trouvée pour ces identifiants");
      }
      lines = charges.map((c) => ({
        label: `${c.label} — ${new Date(c.date).toLocaleDateString("fr-FR")}`,
        amount: c.amount * (c.rate || 1),
      }));
      chargeCount = charges.length;
      rebilledChargeIds = charges.map((c) => c.id);
      invoiceType = optionalEnum(INVOICE_TYPES, body.type, "Type de document") ?? "CHARGES";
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
      lines = (body.lines ?? []).map((l: InvoiceLine) => {
        const qty = Math.max(0, Number(l.qty ?? 1) || 0);
        const unitPrice = Number(l.unitPrice ?? 0);
        const amount = Number(l.amount ?? qty * unitPrice);
        if (!Number.isFinite(unitPrice) || unitPrice < 0) {
          throw new BusinessError("Prix unitaire invalide (négatif refusé)");
        }
        if (!Number.isFinite(amount) || amount < 0) {
          // Montants négatifs interdits : un avoir passe par le type CREDIT dédié
          throw new BusinessError("Montant de ligne invalide (négatif refusé — utilisez le type « Avoir »)");
        }
        return { label: boundedRequired(l.label, "Libellé de ligne", 200), qty, unitPrice, amount };
      });
      if (!lines.length) {
        throw new BusinessError("Au moins une ligne est requise");
      }
      invoiceType = optionalEnum(INVOICE_TYPES, body.type, "Type de document") ?? "PROFORMA";
    }

    // Références vérifiées (sinon violation FK → 500) : bail et bien de l'agence
    if (body.leaseId) {
      const lease = await db.lease.findFirst({ where: { id: String(body.leaseId), agencyId }, select: { id: true } });
      if (!lease) throw new BusinessError("Bail introuvable", 404);
    }
    if (propertyId) {
      const prop = await db.property.findFirst({ where: { id: String(propertyId), agencyId }, select: { id: true } });
      if (!prop) throw new BusinessError("Bien introuvable", 404);
      propertyId = prop.id;
    }

    const date = parseFlexibleDate(body.date) ?? new Date();
    // Verrouillage de période : pas de facture antidatée avant la période verrouillée
    try {
      await assertUnlocked(date);
    } catch (e) {
      if (e instanceof PeriodLockedError) {
        return NextResponse.json(
          { error: e.message, code: "PERIOD_LOCKED", lockedUntil: e.lockedUntil.toISOString() },
          { status: 409 }
        );
      }
      throw e;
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
    const invoice = await transaction(db, async (tx) => {
      const number = await nextInvoiceNumber(tx, agencyId, invoiceType);
      return tx.invoice.create({
        data: {
          agencyId,
          number,
          type: invoiceType,
          leaseId: body.leaseId || null, tenantId,
          propertyId,
          date,
          periodLabel: bounded(body.periodLabel, 100),
          status: invoiceType === "PROFORMA" ? "DRAFT" : "ISSUED",
          subtotal, taxesJson: JSON.stringify(taxes), total,
          currency: body.currency || "GNF",
          clientName, clientInfo,
          notes: bounded(body.notes, 1000)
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
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de création" }, { status: 500 });
  }
}
