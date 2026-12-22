import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { requireEnum, requirePositiveAmount, parseFlexibleDate, bounded } from "@/lib/validate";
import { transaction, createTxWithBalance } from "@/lib/treasury";
import { runTemporalSync } from "@/lib/schedule";
import { nextInvoiceNumber, monthLabelFr } from "@/lib/invoice";
import { PAYMENT_METHODS, INVOICE_STATUS } from "@/lib/constants";
import type { InvoiceTax, InvoiceLine } from "@/lib/types";

async function requireStaff(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
  }
  return null;
}

function errorResponse(e: unknown): NextResponse {
  if (e instanceof PeriodLockedError) {
    return NextResponse.json(
      { error: e.message, code: "PERIOD_LOCKED", lockedUntil: e.lockedUntil.toISOString() },
      { status: 409 }
    );
  }
  if (e instanceof BusinessError) {
    return NextResponse.json({ error: e.message }, { status: e.status });
  }
  console.error(e);
  return NextResponse.json({ error: "Erreur d'encaissement" }, { status: 500 });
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
 *  1. le montant est alloué aux échéances triées par dueDate ascendant —
 *     allocation OPTIMISTE (updateMany conditionnel sur paidAmount) : deux
 *     encaissements simultanés ne peuvent plus double-imputer le reste dû ;
 *  2. UNE seule quittance est émise, une ligne par échéance imputée,
 *     l'excédent devient « Avance sur loyers futurs » ;
 *  3. Payment, quittance numérotée, mouvement IN et solde du compte via le
 *     helper de trésorerie — le tout dans une transaction ACID rejouée en cas
 *     de conflit d'allocation (3 tentatives, puis 409).
 */
export async function POST(req: NextRequest) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const agencyId = await getAgencyId();
    const body = await req.json();
    const amount = requirePositiveAmount(body.amount, "Montant");
    const method = body.method ? requireEnum(PAYMENT_METHODS, body.method, "Mode de paiement") : "CASH";
    const date = parseFlexibleDate(body.date) ?? new Date();
    const invoiceType = body.invoiceType ? requireEnum({ RECEIPT: "Quittance", INVOICE: "Facture", CHARGES: "Refacturation" }, body.invoiceType, "Type de document") : "RECEIPT";
    // Multi-devises non supporté à l'encaissement tant que la conversion n'est
    // pas propagée quittance + trésorerie de façon cohérente.
    const currency = body.currency || "GNF";
    if (currency !== "GNF") {
      throw new BusinessError("Seule la devise GNF est prise en charge pour les encaissements");
    }

    // Moteur temporel : statuts à jour avant imputation
    await runTemporalSync(agencyId);

    // Verrouillage de période : pas d'écriture datée avant lockedUntil
    try {
      await assertUnlocked(date);
    } catch (e) {
      throw e; // géré par errorResponse
    }

    // Échéances visées : dueIds[] (≥1) — le chemin historique dueId unique est
    // conservé comme cas particulier (dueIds = [dueId]).
    const requestedIds: string[] = Array.isArray(body.dueIds) && body.dueIds.length
      ? body.dueIds.map(String)
      : body.dueId
        ? [String(body.dueId)]
        : [];

    const MAX_ATTEMPTS = 3;
    let result: {
      paymentId: string;
      invoiceId: string;
      invoiceNumber: string;
      allocations: { dueId: string; amount: number; status: string }[];
    } | null = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS && !result; attempt++) {
      try {
        result = await transaction(db, async (tx) => {
          let leaseId: string | null = null;
          let propertyId: string | null = body.propertyId ?? null;
          let tenantId: string | null = body.tenantId ?? null;
          let periodLabel: string | null = null;
          let firstDueId: string | null = null;
          let leaseTenant: { name: string; phone: string | null; email: string | null } | null = null;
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
                    property: { select: { name: true } },
                    tenant: { select: { name: true, phone: true, email: true } },
                  },
                },
              },
            });
            if (dues.length !== requestedIds.length) {
              throw new BusinessError("Échéance introuvable", 404);
            }
            const first = dues[0];
            firstDueId = first.id;
            leaseId = first.leaseId;
            propertyId = first.propertyId ?? first.lease?.propertyId ?? propertyId;
            tenantId = first.tenantId ?? first.lease?.tenantId ?? tenantId;
            periodLabel = monthLabelFr(new Date(first.dueDate));
            // Locataire déjà dans l'include — zéro requête supplémentaire
            leaseTenant = first.lease?.tenant ?? null;

            // Imputation oldest-first, allocation optimiste :
            // updateMany conditionnel — si paidAmount a changé entre-temps
            // (paiement concurrent), la ligne n'est pas mise à jour (count 0)
            // et la transaction entière est rejouée.
            let remaining = amount;
            for (const due of dues) {
              if (remaining <= 0) break;
              const dueRemaining = Math.max(0, due.amount - due.paidAmount);
              if (dueRemaining <= 0) continue;
              const part = Math.min(remaining, dueRemaining);
              remaining -= part;
              const newPaid = due.paidAmount + part;
              const status = newPaid >= due.amount ? "PAID" : "PARTIAL";
              const updated = await tx.due.updateMany({
                where: { id: due.id, paidAmount: due.paidAmount },
                data: { paidAmount: newPaid, status },
              });
              if (updated.count === 0) {
                throw new BusinessError("__CONCURRENT_ALLOC__", 409);
              }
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
            const lease = await tx.lease.findFirst({
              where: { id: body.leaseId, agencyId },
              include: { tenant: { select: { name: true, phone: true, email: true } } },
            });
            if (!lease) throw new BusinessError("Bail introuvable", 404);
            leaseId = lease.id;
            propertyId = lease.propertyId;
            tenantId = lease.tenantId;
            leaseTenant = lease.tenant ?? null;
            lines = [{ label: bounded(body.label, 200) ?? "Loyer", amount }];
          } else {
            if (body.propertyId) {
              const prop = await tx.property.findFirst({
                where: { id: String(body.propertyId), agencyId },
                select: { id: true },
              });
              if (!prop) throw new BusinessError("Bien introuvable", 404);
              propertyId = prop.id;
            }
            lines = [{ label: bounded(body.label, 200) ?? "Encaissement", amount }];
          }

          const payment = await tx.payment.create({
            data: {
              agencyId, leaseId, dueId: firstDueId,
              propertyId, tenantId, amount, currency,
              method, reference: bounded(body.reference, 120), date,
              notes: bounded(body.notes, 500),
            },
          });

          // Quittance / facture — numérotation séquentielle + taxes paramétrées
          const number = await nextInvoiceNumber(tx, agencyId, invoiceType);
          const activeTaxes = await tx.tax.findMany({
            where: { agencyId, active: true, appliesTo: { in: taxScope(invoiceType) } },
          });
          const subtotal = amount;
          const taxes: InvoiceTax[] = activeTaxes.map((t) => ({
            name: t.name, rate: t.rate, amount: Math.round((subtotal * t.rate) / 100),
          }));
          const total = subtotal + taxes.reduce((s, t) => s + t.amount, 0);

          let clientName = bounded(body.clientName, 200);
          let clientInfo = bounded(body.clientInfo, 300);
          // Locataire déjà présent dans les includes (échéance ou bail) —
          // aucune requête supplémentaire dans la transaction.
          if (tenantId && !clientName) {
            clientName = leaseTenant?.name ?? null;
            clientInfo = clientInfo ?? leaseTenant?.phone ?? leaseTenant?.email ?? null;
          }

          const invoice = await tx.invoice.create({
            data: {
              agencyId, number, type: invoiceType, leaseId,
              tenantId, propertyId, paymentId: payment.id, date,
              periodLabel, status: INVOICE_STATUS.PAID, subtotal,
              taxesJson: JSON.stringify(taxes), total, currency,
              clientName, clientInfo,
              notes: bounded(body.invoiceNotes, 1000) ?? "Document à transmettre au locataire par l'agence.",
              linesJson: JSON.stringify(lines),
            },
          });
          await tx.payment.update({ where: { id: payment.id }, data: { invoiceId: invoice.id } });

          // Mouvement financier + solde du compte — helper unique (compte validé dans l'agence)
          await createTxWithBalance(tx, {
            agencyId,
            propertyId,
            accountId: body.accountId ? String(body.accountId) : null,
            type: "IN",
            category: "LOYER",
            label: lines[0]?.label ?? "Encaissement",
            amount,
            currency: "GNF",
            date,
            refType: "RENT",
            refId: payment.id,
          });

          return {
            paymentId: payment.id,
            invoiceId: invoice.id,
            invoiceNumber: invoice.number,
            allocations,
          };
        });
      } catch (e) {
        // Conflit d'allocation concurrente → rejeu de la transaction complète
        if (e instanceof BusinessError && e.message === "__CONCURRENT_ALLOC__") {
          if (attempt === MAX_ATTEMPTS) {
            throw new BusinessError(
              "Échéance modifiée entre-temps (encaissement simultané) — rechargez et réessayez",
              409
            );
          }
          await new Promise((r) => setTimeout(r, 120 * attempt));
          continue;
        }
        throw e;
      }
    }

    const final = result!;

    await writeAudit(db, {
      action: "PAYMENT",
      entity: "Payment",
      entityId: final.paymentId,
      label: final.invoiceNumber,
      details: {
        amount,
        method,
        dueCount: final.allocations.length,
        allocations: final.allocations,
      },
    });

    return NextResponse.json(
      {
        paymentId: final.paymentId,
        invoiceId: final.invoiceId,
        invoiceNumber: final.invoiceNumber,
        allocations: final.allocations,
      },
      { status: 201 }
    );
  } catch (e) {
    return errorResponse(e);
  }
}
