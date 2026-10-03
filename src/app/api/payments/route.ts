import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { nextInvoiceNumber, monthLabelFr } from "@/lib/invoice";
import type { InvoiceTax, InvoiceLine } from "@/lib/types";

export async function GET() {
  try {
    const agencyId = await getAgencyId();
    const payments = await db.payment.findMany({
      where: { agencyId },
      orderBy: { date: "desc" },
      include: {
        lease: {
          select: { tenant: { select: { name: true } }, property: { select: { name: true } } },
        },
        property: { select: { name: true } },
        invoice: { select: { number: true } },
      },
    });
    return NextResponse.json({
      payments: payments.map((p) => ({
        id: p.id, leaseId: p.leaseId, dueId: p.dueId, propertyId: p.propertyId,
        propertyName: p.property?.name ?? p.lease?.property?.name ?? null,
        tenantName: p.lease?.tenant?.name ?? null,
        amount: p.amount, currency: p.currency, method: p.method, reference: p.reference,
        date: p.date, notes: p.notes, invoiceNumber: p.invoice?.number ?? null,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

/**
 * Enregistre un paiement : solde l'échéance, émet la quittance/facture numérotée,
 * crée le mouvement financier d'entrée et met à jour le solde du compte —
 * le tout dans une transaction ACID.
 */
export async function POST(req: NextRequest) {
  try {
    const agencyId = await getAgencyId();
    const body = await req.json();
    const amount = Number(body.amount);
    if (!amount || amount <= 0) {
      return NextResponse.json({ error: "Montant invalide" }, { status: 400 });
    }
    const method = body.method || "CASH";
    const date = body.date ? new Date(body.date) : new Date();

    const result = await db.$transaction(async (tx) => {
      let lease = null;
      let due = null;
      let propertyId = body.propertyId ?? null;
      let tenantId = body.tenantId ?? null;
      let periodLabel: string | null = null;
      let lines: InvoiceLine[] = [];

      if (body.dueId) {
        due = await tx.due.findFirst({ where: { id: body.dueId, agencyId } });
        if (!due) throw new Error("Échéance introuvable");
        lease = await tx.lease.findFirst({ where: { id: due.leaseId, agencyId } });
        propertyId = due.propertyId ?? lease?.propertyId ?? null;
        tenantId = due.tenantId ?? lease?.tenantId ?? null;
        periodLabel = monthLabelFr(new Date(due.dueDate));
        const remaining = Math.max(0, due.amount - due.paidAmount);
        const newPaid = Math.min(due.paidAmount + amount, due.amount + amount); // excédent accepté (avance)
        const paidWithin = Math.min(amount, remaining);
        const status =
          due.paidAmount + paidWithin >= due.amount
            ? "PAID"
            : due.paidAmount + paidWithin > 0
              ? "PARTIAL"
              : due.dueDate < date
                ? "LATE"
                : "UPCOMING";
        await tx.due.update({
          where: { id: due.id },
          data: { paidAmount: { increment: paidWithin }, status },
        });
        const monthlyRent = lease?.rentAmount ?? due.amount;
        lines = [
          { label: `Loyer — ${periodLabel}`, amount: Math.min(amount, due.amount) },
        ];
        if (amount > due.amount && lease?.chargesAmount) {
          lines.push({ label: "Charges locatives", amount: amount - due.amount });
        }
      } else if (body.leaseId) {
        lease = await tx.lease.findFirst({ where: { id: body.leaseId, agencyId } });
        if (!lease) throw new Error("Bail introuvable");
        propertyId = lease.propertyId;
        tenantId = lease.tenantId;
        lines = [{ label: body.label ?? "Loyer", amount }];
      } else {
        lines = [{ label: body.label ?? "Encaissement", amount }];
      }

      const payment = await tx.payment.create({
        data: {
          agencyId, leaseId: lease?.id ?? null, dueId: due?.id ?? null,
          propertyId, tenantId, amount, currency: body.currency || "GNF",
          method, reference: body.reference || null, date,
          notes: body.notes || null,
        },
      });

      // Quittance / facture — numérotation séquentielle + taxes paramétrées
      const invoiceType = body.invoiceType || "RECEIPT";
      const number = await nextInvoiceNumber(tx, agencyId, invoiceType);
      const activeTaxes = await tx.tax.findMany({ where: { agencyId, active: true } });
      const subtotal = amount;
      const taxes: InvoiceTax[] = activeTaxes.map((t) => ({
        name: t.name, rate: t.rate, amount: Math.round((subtotal * t.rate) / 100),
      }));
      const total = subtotal + taxes.reduce((s, t) => s + t.amount, 0);

      let clientName = body.clientName ?? null;
      let clientInfo = body.clientInfo ?? null;
      if (lease && !clientName) {
        const tenant = await tx.tenant.findFirst({ where: { id: lease.tenantId } });
        clientName = tenant?.name ?? null;
        clientInfo = tenant?.phone ?? tenant?.email ?? null;
      }
      let propertyName: string | null = null;
      if (propertyId) {
        const prop = await tx.property.findFirst({ where: { id: propertyId }, select: { name: true } });
        propertyName = prop?.name ?? null;
      }

      const invoice = await tx.invoice.create({
        data: {
          agencyId, number, type: invoiceType, leaseId: lease?.id ?? null,
          tenantId, propertyId, paymentId: payment.id, date,
          periodLabel, status: "PAID", subtotal,
          taxesJson: JSON.stringify(taxes), total, currency: body.currency || "GNF",
          clientName, clientInfo,
          notes: body.invoiceNotes ?? "Document à transmettre au locataire par l'agence.",
          linesJson: JSON.stringify(lines),
        },
      });
      await tx.payment.update({ where: { id: payment.id }, data: { invoiceId: invoice.id } });

      // Mouvement financier — entrée
      const txRow = await tx.tx.create({
        data: {
          agencyId, propertyId, accountId: body.accountId || null, type: "IN",
          category: "LOYER", label: lines[0]?.label ?? "Encaissement",
          amount, currency: "GNF", date, refType: "RENT", refId: payment.id,
        },
      });

      return { payment, invoice, txId: txRow.id, propertyName };
    });

    return NextResponse.json(
      { paymentId: result.payment.id, invoiceId: result.invoice.id, invoiceNumber: result.invoice.number },
      { status: 201 }
    );
  } catch (e) {
    console.error(e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Erreur d'encaissement" },
      { status: 500 }
    );
  }
}
