import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope } from "@/lib/agency";
import { getSessionUser, isAdmin, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { runTemporalSync } from "@/lib/schedule";
import { computeAllMetrics, toPublicMetrics } from "@/lib/calc";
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

async function requireAdmin(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isAdmin(user.role)) {
    return NextResponse.json({ error: "Action réservée aux administrateurs" }, { status: 403 });
  }
  return null;
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const { agencyId, ownerId } = await getScope();
    // Moteur temporel : statuts et échéanciers à jour avant lecture
    await runTemporalSync(agencyId);
    const p = await db.property.findFirst({ where: { id, agencyId }, include: { owner: true } });
    if (!p) return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });
    // Cloisonnement propriétaire : un bien hors périmètre est invisible (404)
    if (ownerId && p.ownerId !== ownerId) {
      return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });
    }

    const [childrenRaw, docs, costs, charges, leasesRaw, paymentsRaw, invoicesRaw, sale, txs, bundle] =
      await Promise.all([
        db.property.findMany({ where: { parentId: id, agencyId }, orderBy: [{ level: "asc" }, { name: "asc" }] }),
        db.doc.findMany({ where: { propertyId: id, agencyId }, orderBy: { createdAt: "desc" } }),
        db.cost.findMany({ where: { propertyId: id, agencyId }, orderBy: { date: "asc" } }),
        db.charge.findMany({ where: { propertyId: id, agencyId }, orderBy: { date: "desc" } }),
        db.lease.findMany({
          where: { propertyId: id, agencyId },
          orderBy: { startDate: "desc" },
          include: { tenant: true },
        }),
        db.payment.findMany({
          where: { propertyId: id, agencyId },
          orderBy: { date: "desc" },
          include: {
            lease: { include: { tenant: true } },
            invoice: { select: { number: true } },
          },
        }),
        db.invoice.findMany({ where: { propertyId: id, agencyId }, orderBy: { date: "desc" } }),
        db.sale.findFirst({ where: { propertyId: id, agencyId } }),
        db.tx.findMany({
          where: { propertyId: id, agencyId },
          orderBy: { date: "desc" },
          include: { account: true },
        }),
        computeAllMetrics(agencyId),
      ]);

    const m = bundle.metrics.get(id)!;
    const leaseIds = leasesRaw.map((l) => l.id);
    const dues = leaseIds.length
      ? await db.due.findMany({ where: { leaseId: { in: leaseIds }, agencyId }, orderBy: { dueDate: "desc" } })
      : [];

    // Fiche de plus-value détaillée
    const gainLines: { label: string; amount: number; kind: "out" | "in" }[] = [];
    const costsByCat = new Map<string, number>();
    for (const c of costs) costsByCat.set(c.category, (costsByCat.get(c.category) ?? 0) + c.amount * (c.rate || 1));
    for (const [cat, amount] of costsByCat) {
      gainLines.push({ label: cat, amount, kind: "out" });
    }
    gainLines.push({ label: "Charges d'exploitation payées", amount: m.chargesTotal, kind: "out" });
    if (sale) {
      gainLines.push({ label: "Prix de vente", amount: sale.salePrice, kind: "in" });
      if (sale.fees) gainLines.push({ label: "Frais de vente", amount: sale.fees, kind: "out" });
    }

    const children = childrenRaw.map((c) => {
      const cm = bundle.metrics.get(c.id)!;
      return {
        id: c.id, parentId: c.parentId, name: c.name, reference: c.reference, type: c.type,
        customType: c.customType, address: c.address, city: c.city, areaSqm: c.areaSqm,
        rooms: c.rooms, level: c.level, description: c.description, photoUrl: c.photoUrl,
        purpose: c.purpose, status: c.status, acquisitionMode: c.acquisitionMode,
        targetRent: c.targetRent, createdAt: c.createdAt.toISOString(),
        metrics: toPublicMetrics(cm),
        activeLease: bundle.activeLeases.get(c.id) ?? null,
      };
    });

    return NextResponse.json({
      property: {
        id: p.id, parentId: p.parentId, name: p.name, reference: p.reference, type: p.type,
        customType: p.customType, address: p.address, city: p.city, gpsLat: p.gpsLat,
        gpsLng: p.gpsLng, areaSqm: p.areaSqm, rooms: p.rooms, level: p.level,
        description: p.description, photoUrl: p.photoUrl, purpose: p.purpose, status: p.status,
        acquisitionMode: p.acquisitionMode, targetRent: p.targetRent, currentValue: p.currentValue,
        createdAt: p.createdAt.toISOString(),
        owner: p.owner
          ? { id: p.owner.id, name: p.owner.name, type: p.owner.type, email: p.owner.email, phone: p.owner.phone, address: p.owner.address, notes: p.owner.notes }
          : null,
        metrics: toPublicMetrics(m),
        activeLease: bundle.activeLeases.get(id) ?? null,
      },
      children,
      docs,
      costs,
      charges,
      leases: leasesRaw.map((l) => ({
        id: l.id, propertyId: l.propertyId, propertyName: p.name, tenantId: l.tenantId,
        tenantName: l.tenant?.name ?? "—", startDate: l.startDate.toISOString(), endDate: l.endDate.toISOString(),
        renewal: l.renewal, rentAmount: l.rentAmount, chargesAmount: l.chargesAmount,
        currency: l.currency, frequency: l.frequency, dueDay: l.dueDay, deposit: l.deposit,
        advance: l.advance, chargesIncluded: l.chargesIncluded, clauses: l.clauses,
        status: l.status, notes: l.notes,
        duesCount: dues.filter((d) => d.leaseId === l.id).length,
        paidCount: dues.filter((d) => d.leaseId === l.id && d.status === "PAID").length,
        lateCount: dues.filter((d) => d.leaseId === l.id && d.status === "LATE").length,
      })),
      dues,
      payments: paymentsRaw.map((pay) => ({
        id: pay.id, leaseId: pay.leaseId, dueId: pay.dueId, propertyId: pay.propertyId,
        propertyName: p.name, tenantName: pay.lease?.tenant?.name ?? null,
        amount: pay.amount, currency: pay.currency, method: pay.method,
        reference: pay.reference, date: pay.date.toISOString(), notes: pay.notes,
        invoiceNumber: pay.invoice?.number ?? null,
      })),
      invoices: invoicesRaw.map((inv) => ({
        id: inv.id, number: inv.number, type: inv.type, leaseId: inv.leaseId,
        tenantId: inv.tenantId, tenantName: leasesRaw.find((l) => l.id === inv.leaseId)?.tenant?.name ?? inv.clientName,
        propertyId: inv.propertyId, propertyName: p.name, date: inv.date,
        periodLabel: inv.periodLabel, status: inv.status, subtotal: inv.subtotal,
        taxes: JSON.parse(inv.taxesJson ?? "[]") as InvoiceTax[],
        total: inv.total, currency: inv.currency, clientName: inv.clientName,
        clientInfo: inv.clientInfo, notes: inv.notes,
        lines: JSON.parse(inv.linesJson) as InvoiceLine[],
        paymentId: inv.paymentId,
      })),
      sale: sale
        ? {
            id: sale.id, propertyId: sale.propertyId, propertyName: p.name,
            buyerName: sale.buyerName, buyerPhone: sale.buyerPhone, buyerEmail: sale.buyerEmail,
            listPrice: sale.listPrice, listDate: sale.listDate, salePrice: sale.salePrice,
            saleDate: sale.saleDate, fees: sale.fees, paymentMode: sale.paymentMode,
            status: sale.status, notes: sale.notes, capitalGain: m.capitalGain,
            capitalGainPct: m.capitalGainPct,
          }
        : null,
      txs: txs.map((t) => ({
        id: t.id, propertyId: t.propertyId, propertyName: p.name,
        accountId: t.accountId, accountName: t.account?.name ?? null,
        type: t.type, category: t.category, label: t.label, amount: t.amount,
        currency: t.currency, date: t.date, refType: t.refType, notes: t.notes,
      })),
      metricsDetail: { gainLines },
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement du bien" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const { id } = await params;
    const agencyId = await getAgencyId();
    const body = await req.json();
    const data: Record<string, unknown> = {};
    // Champs texte non nullables en base : jamais null, seulement une valeur non vide
    const stringFields = [
      "name", "type", "purpose", "status",
    ];
    for (const f of stringFields) {
      if (body[f] !== undefined && body[f] !== null && String(body[f]).trim() !== "") data[f] = body[f];
    }
    const nullableFields = [
      "reference", "customType", "address", "city", "description", "photoUrl",
      "acquisitionMode", "ownerId",
    ];
    for (const f of nullableFields) {
      if (body[f] !== undefined) data[f] = body[f] || null;
    }
    for (const f of ["areaSqm", "rooms", "gpsLat", "gpsLng", "targetRent", "currentValue"]) {
      if (body[f] !== undefined) {
        if (body[f] === null || body[f] === "") {
          data[f] = null;
        } else {
          const n = Number(body[f]);
          if (!Number.isFinite(n)) {
            return NextResponse.json({ error: `Valeur numérique invalide : ${f}` }, { status: 400 });
          }
          data[f] = n;
        }
      }
    }
    if (Object.keys(data).length === 0) {
      return NextResponse.json({ ok: true });
    }
    const updated = await db.property.updateMany({ where: { id, agencyId }, data: data as never });
    if (updated.count === 0) return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });
    await writeAudit(db, {
      action: "UPDATE",
      entity: "Property",
      entityId: id,
      label: String(data.name ?? "Bien"),
      details: { fields: Object.keys(data) },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = await requireAdmin();
    if (guard) return guard;

    const { id } = await params;
    const agencyId = await getAgencyId();
    const p = await db.property.findFirst({ where: { id, agencyId } });
    if (!p) return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });
    const children = await db.property.count({ where: { parentId: id } });
    if (children > 0) {
      return NextResponse.json(
        { error: "Supprimez d'abord les unités de ce bien." },
        { status: 409 }
      );
    }
    const leases = await db.lease.findMany({ where: { propertyId: id }, select: { id: true } });
    const leaseIds = leases.map((l) => l.id);
    await db.$transaction(async (tx) => {
      // Ordre respectant les clés étrangères : factures (→ paymentId) avant paiements,
      // paiements (→ dueId, invoiceId) avant échéances et baux.
      await tx.invoice.deleteMany({ where: { propertyId: id } });
      if (leaseIds.length) {
        await tx.payment.deleteMany({ where: { leaseId: { in: leaseIds } } });
        await tx.due.deleteMany({ where: { leaseId: { in: leaseIds } } });
        await tx.lease.deleteMany({ where: { id: { in: leaseIds } } });
      }
      // Les mouvements supprimés avec le bien sont déduits du solde de leur compte
      // (invariant : solde d'un compte = somme de ses mouvements).
      const removedTxs = await tx.tx.findMany({ where: { propertyId: id, accountId: { not: null } } });
      const deltas = new Map<string, number>();
      for (const t of removedTxs) {
        if (!t.accountId) continue;
        deltas.set(t.accountId, (deltas.get(t.accountId) ?? 0) + (t.type === "IN" ? -t.amount : t.amount));
      }
      for (const [accountId, delta] of deltas) {
        await tx.account.update({ where: { id: accountId }, data: { balance: { increment: delta } } });
      }
      await tx.tx.deleteMany({ where: { propertyId: id } });
      await tx.saleInstallment.deleteMany({ where: { sale: { propertyId: id } } });
      await tx.sale.deleteMany({ where: { propertyId: id } });
      await tx.incident.deleteMany({ where: { propertyId: id } });
      await tx.charge.deleteMany({ where: { propertyId: id } });
      await tx.cost.deleteMany({ where: { propertyId: id } });
      await tx.doc.deleteMany({ where: { propertyId: id } });
      await tx.propertyPhoto.deleteMany({ where: { propertyId: id } });
      await tx.property.delete({ where: { id } });
    });
    await writeAudit(db, {
      action: "DELETE",
      entity: "Property",
      entityId: id,
      label: p.name,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
