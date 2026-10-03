import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { computeAllMetrics, toPublicMetrics } from "@/lib/calc";
import type { InvoiceTax, InvoiceLine } from "@/lib/types";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const agencyId = await getAgencyId();
    const p = await db.property.findFirst({ where: { id, agencyId }, include: { owner: true } });
    if (!p) return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });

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
          include: { lease: { include: { tenant: true } } },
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
    gainLines.push({ label: "Charges d'exploitation cumulées", amount: m.chargesTotal, kind: "out" });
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
        tenantName: l.tenant?.name ?? "—", startDate: l.startDate, endDate: l.endDate,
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
        reference: pay.reference, date: pay.date, notes: pay.notes, invoiceNumber: pay.invoiceId ?? null,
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
    const { id } = await params;
    const agencyId = await getAgencyId();
    const body = await req.json();
    const data: Record<string, unknown> = {};
    const fields = [
      "name", "reference", "type", "customType", "address", "city", "description",
      "photoUrl", "purpose", "status", "acquisitionMode", "ownerId",
    ];
    for (const f of fields) if (body[f] !== undefined) data[f] = body[f] || null;
    for (const f of ["areaSqm", "rooms", "gpsLat", "gpsLng", "targetRent", "currentValue"]) {
      if (body[f] !== undefined) data[f] = body[f] === null || body[f] === "" ? null : Number(body[f]);
    }
    const updated = await db.property.updateMany({ where: { id, agencyId }, data: data as never });
    if (updated.count === 0) return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour" }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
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
      if (leaseIds.length) {
        await tx.payment.deleteMany({ where: { leaseId: { in: leaseIds } } });
        await tx.due.deleteMany({ where: { leaseId: { in: leaseIds } } });
        await tx.lease.deleteMany({ where: { id: { in: leaseIds } } });
      }
      await tx.invoice.deleteMany({ where: { propertyId: id } });
      await tx.tx.deleteMany({ where: { propertyId: id } });
      await tx.sale.deleteMany({ where: { propertyId: id } });
      await tx.charge.deleteMany({ where: { propertyId: id } });
      await tx.cost.deleteMany({ where: { propertyId: id } });
      await tx.doc.deleteMany({ where: { propertyId: id } });
      await tx.property.delete({ where: { id } });
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression" }, { status: 500 });
  }
}
