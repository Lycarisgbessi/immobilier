import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { transaction } from "@/lib/treasury";
import { getAgencyId, getScope } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { nextInvoiceNumber } from "@/lib/invoice";
import { INVOICE_STATUS } from "@/lib/constants";
import type { InvoiceTax, InvoiceLine } from "@/lib/types";

type Params = { params: Promise<{ id: string }> };

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

function safeParseRefs(refsJson: string | null): { chargeIds?: string[] } | null {
  if (!refsJson) return null;
  try {
    return JSON.parse(refsJson) as { chargeIds?: string[] };
  } catch {
    return null;
  }
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const { agencyId, ownerId } = await getScope();
    // Cloisonnement propriétaire : facture rattachée à ses biens (ou unités) uniquement
    const inv = await db.invoice.findFirst({
      where: {
        id,
        agencyId,
        ...(ownerId
          ? {
              OR: [
                { property: { OR: [{ ownerId }, { parent: { ownerId } }] } },
                { lease: { property: { OR: [{ ownerId }, { parent: { ownerId } }] } } },
              ],
            }
          : {}),
      },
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
        refs: safeParseRefs(inv.refsJson),
      },
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const { id } = await params;
    const agencyId = await getAgencyId();
    const body = await req.json();

    // Conversion d'une proforma en facture définitive
    if (body.action === "convert") {
      const inv = await db.invoice.findFirst({ where: { id, agencyId } });
      if (!inv) return NextResponse.json({ error: "Facture introuvable" }, { status: 404 });
      if (inv.type !== "PROFORMA") {
        return NextResponse.json({ error: "Seule une proforma peut être convertie" }, { status: 400 });
      }
      if (inv.status === "CANCELLED") {
        return NextResponse.json({ error: "Proforma annulée — conversion impossible" }, { status: 400 });
      }
      // Anti double facturation : une proforma déjà convertie ne l'est pas deux fois
      if ((inv.notes ?? "").includes("Convertie en ")) {
        return NextResponse.json(
          { error: "Cette proforma a déjà été convertie en facture — conversion unique." },
          { status: 409 }
        );
      }
      const created = await transaction(db, async (tx) => {
        const number = await nextInvoiceNumber(tx, agencyId, "INVOICE");
        const newInvoice = await tx.invoice.create({
          data: {
            agencyId,
            number,
            type: "INVOICE",
            leaseId: inv.leaseId,
            tenantId: inv.tenantId,
            propertyId: inv.propertyId,
            date: new Date(),
            periodLabel: inv.periodLabel,
            status: "ISSUED",
            subtotal: inv.subtotal,
            taxesJson: inv.taxesJson,
            total: inv.total,
            currency: inv.currency,
            clientName: inv.clientName,
            clientInfo: inv.clientInfo,
            notes: [inv.notes ?? null, `Convertie depuis la proforma ${inv.number}`]
              .filter(Boolean)
              .join("\n"),
            linesJson: inv.linesJson,
            refsJson: inv.refsJson,
          },
        });
        // Trace sur la proforma source (statut inchangé)
        await tx.invoice.update({
          where: { id: inv.id },
          data: {
            notes: [inv.notes ?? null, `Convertie en ${number}`].filter(Boolean).join("\n"),
          },
        });
        return newInvoice;
      });
      await writeAudit(db, {
        action: "STATUS",
        entity: "Invoice",
        entityId: created.id,
        label: `Proforma convertie en ${created.number}`,
        details: { sourceId: inv.id, sourceNumber: inv.number },
      });
      return NextResponse.json({ id: created.id, number: created.number }, { status: 201 });
    }

    if (body.status) {
      const status = String(body.status);
      if (!(INVOICE_STATUS as Record<string, string>)[status]) {
        throw new BusinessError("Valeur invalide pour « Statut »");
      }
      const updated = await db.invoice.updateMany({
        where: { id, agencyId },
        data: { status },
      });
      if (updated.count > 0) {
        await writeAudit(db, {
          action: "STATUS",
          entity: "Invoice",
          entityId: id,
          label: `Facture → ${status}`,
        });
      }
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}
