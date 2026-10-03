import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { runTemporalSync } from "@/lib/schedule";
import { nextInvoiceNumber, monthLabelFr } from "@/lib/invoice";
import type { InvoiceTax, InvoiceLine } from "@/lib/types";

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

function lockedResponse(e: unknown): NextResponse | null {
  if (e instanceof PeriodLockedError) {
    return NextResponse.json(
      { error: e.message, code: "PERIOD_LOCKED", lockedUntil: e.lockedUntil.toISOString() },
      { status: 409 }
    );
  }
  return null;
}

export async function GET() {
  try {
    const { agencyId, ownerId } = await getScope();
    const payments = await db.payment.findMany({
      where: { agencyId, ...(ownerId ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } } : {}) },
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
        date: p.date.toISOString(), notes: p.notes, invoiceNumber: p.invoice?.number ?? null,
      })),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

/** Taxes applicables : quittance loyer (RECEIPT/INVOICE) → RENT+ALL ; charges → CHARGES+ALL. */
function taxScope(invoiceType: string): string[] {
  return invoiceType === "CHARGES" ? ["CHARGES", "ALL"] : ["RENT", "ALL"];
}

/**
 * Enregistre un paiement — simple (une échéance) ou groupé (plusieurs échéances,
 * imputation oldest-first) :
 *  1. le montant est alloué aux échéances triées par dueDate ascendant
 *     (paidAmount incrémenté, statut PARTIAL/PAID) ;
 *  2. UNE seule quittance est émise, une ligne par échéance imputée
 *     (« Loyer — {période} »), l'excédent devient « Avance sur loyers futurs » ;
 *  3. Payment (dueId = première échéance), mouvement IN et solde du compte,
 *     numérotation de quittance atomique — le tout dans une transaction ACID.
 */
export async function POST(req: NextRequest) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const agencyId = await getAgencyId();
    const body = await req.json();
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Montant invalide" }, { status: 400 });
    }
    const method = body.method || "CASH";
    const date = body.date ? new Date(body.date) : new Date();

    // Moteur temporel : statuts à jour avant imputation
    await runTemporalSync(agencyId);

    // Verrouillage de période : pas d'écriture datée avant lockedUntil
    try {
      await assertUnlocked(date);
    } catch (e) {
      const lr = lockedResponse(e);
      if (lr) return lr;
      throw e;
    }

    // Échéances visées : dueIds[] (≥1) — le chemin historique dueId unique est
    // conservé comme cas particulier (dueIds = [dueId]).
    const requestedIds: string[] = Array.isArray(body.dueIds) && body.dueIds.length
      ? body.dueIds.map(String)
      : body.dueId
        ? [String(body.dueId)]
        : [];

    const result = await db.$transaction(async (tx) => {
      let leaseId: string | null = null;
      let propertyId: string | null = body.propertyId ?? null;
      let tenantId: string | null = body.tenantId ?? null;
      let periodLabel: string | null = null;
      let firstDueId: string | null = null;
      let lines: InvoiceLine[] = [];
      const allocations: { dueId: string; amount: number; status: string }[] = [];

      if (requestedIds.length) {
        const dues = await tx.due.findMany({
          where: { id: { in: requestedIds }, agencyId },
          orderBy: { dueDate: "asc" },
          include: {
            lease: {
              select: {
                propertyId: true, tenantId: true,
                property: { select: { name: true } }, tenant: { select: { name: true } },
              },
            },
          },
        });
        if (dues.length !== requestedIds.length) {
          throw new Error("Échéance introuvable");
        }
        const first = dues[0];
        firstDueId = first.id;
        leaseId = first.leaseId;
        propertyId = first.propertyId ?? first.lease?.propertyId ?? propertyId;
        tenantId = first.tenantId ?? first.lease?.tenantId ?? tenantId;
        periodLabel = monthLabelFr(new Date(first.dueDate));

        // Imputation oldest-first
        let remaining = amount;
        for (const due of dues) {
          if (remaining <= 0) break;
          const dueRemaining = Math.max(0, due.amount - due.paidAmount);
          if (dueRemaining <= 0) continue;
          const part = Math.min(remaining, dueRemaining);
          remaining -= part;
          const newPaid = due.paidAmount + part;
          const status = newPaid >= due.amount ? "PAID" : "PARTIAL";
          await tx.due.update({
            where: { id: due.id },
            data: { paidAmount: newPaid, status },
          });
          allocations.push({ dueId: due.id, amount: part, status });
          const propertyName = due.lease?.property?.name ?? null;
          const spansProperties = new Set(dues.map((d) => d.lease?.propertyId ?? d.propertyId)).size > 1;
          const label = `Loyer — ${monthLabelFr(new Date(due.dueDate))}${
            spansProperties && propertyName ? ` — ${propertyName}` : ""
          }`;
          lines.push({ label, amount: part });
        }
        if (remaining > 0) {
          lines.push({ label: "Avance sur loyers futurs", amount: remaining });
        }
        if (lines.length === 0) {
          // Toutes les échéances visées étaient déjà soldées : avance
          lines.push({ label: "Avance sur loyers futurs", amount });
        }
      } else if (body.leaseId) {
        const lease = await tx.lease.findFirst({ where: { id: body.leaseId, agencyId } });
        if (!lease) throw new Error("Bail introuvable");
        leaseId = lease.id;
        propertyId = lease.propertyId;
        tenantId = lease.tenantId;
        lines = [{ label: body.label ?? "Loyer", amount }];
      } else {
        lines = [{ label: body.label ?? "Encaissement", amount }];
      }

      const payment = await tx.payment.create({
        data: {
          agencyId, leaseId, dueId: firstDueId,
          propertyId, tenantId, amount, currency: body.currency || "GNF",
          method, reference: body.reference || null, date,
          notes: body.notes || null,
        },
      });

      // Quittance / facture — numérotation séquentielle + taxes paramétrées
      const invoiceType = body.invoiceType || "RECEIPT";
      const number = await nextInvoiceNumber(tx, agencyId, invoiceType);
      const activeTaxes = await tx.tax.findMany({
        where: { agencyId, active: true, appliesTo: { in: taxScope(invoiceType) } },
      });
      const subtotal = amount;
      const taxes: InvoiceTax[] = activeTaxes.map((t) => ({
        name: t.name, rate: t.rate, amount: Math.round((subtotal * t.rate) / 100),
      }));
      const total = subtotal + taxes.reduce((s, t) => s + t.amount, 0);

      let clientName = body.clientName ?? null;
      let clientInfo = body.clientInfo ?? null;
      if (tenantId && !clientName) {
        const tenant = await tx.tenant.findFirst({ where: { id: tenantId } });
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
          agencyId, number, type: invoiceType, leaseId,
          tenantId, propertyId, paymentId: payment.id, date,
          periodLabel, status: "PAID", subtotal,
          taxesJson: JSON.stringify(taxes), total, currency: body.currency || "GNF",
          clientName, clientInfo,
          notes: body.invoiceNotes ?? "Document à transmettre au locataire par l'agence.",
          linesJson: JSON.stringify(lines),
        },
      });
      await tx.payment.update({ where: { id: payment.id }, data: { invoiceId: invoice.id } });

      // Mouvement financier — entrée (+ solde du compte si renseigné)
      const txRow = await tx.tx.create({
        data: {
          agencyId, propertyId, accountId: body.accountId || null, type: "IN",
          category: "LOYER", label: lines[0]?.label ?? "Encaissement",
          amount, currency: "GNF", date, refType: "RENT", refId: payment.id,
        },
      });
      if (body.accountId) {
        const account = await tx.account.findFirst({
          where: { id: body.accountId, agencyId },
        });
        if (account) {
          await tx.account.update({
            where: { id: account.id },
            data: { balance: { increment: amount } },
          });
        }
      }

      return { payment, invoice, txId: txRow.id, allocations };
    });

    await writeAudit(db, {
      action: "PAYMENT",
      entity: "Payment",
      entityId: result.payment.id,
      label: result.invoice.number,
      details: {
        amount,
        method,
        dueCount: result.allocations.length,
        allocations: result.allocations,
      },
    });

    return NextResponse.json(
      {
        paymentId: result.payment.id,
        invoiceId: result.invoice.id,
        invoiceNumber: result.invoice.number,
        allocations: result.allocations,
      },
      { status: 201 }
    );
  } catch (e) {
    const lr = lockedResponse(e);
    if (lr) return lr;
    console.error(e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Erreur d'encaissement" },
      { status: 500 }
    );
  }
}
