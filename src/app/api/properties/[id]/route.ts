import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope } from "@/lib/agency";
import { getSessionUser, isAdmin, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import {
  optionalEnum, bounded, isSafePhotoRef,
} from "@/lib/validate";
import { transaction, deleteTxWithBalance } from "@/lib/treasury";
import { runTemporalSync } from "@/lib/schedule";
import { computeAllMetrics, toPublicMetrics } from "@/lib/calc";
import {
  PROPERTY_TYPES, PROPERTY_STATUS, PROPERTY_PURPOSE, ACQUISITION_MODES,
} from "@/lib/constants";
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
    // Nom : non-nullable en base → seule une valeur non vide est acceptée
    const name = bounded(body.name, 200);
    if (name) data.name = name;
    const type = optionalEnum(PROPERTY_TYPES, body.type, "Type de bien");
    if (type) data.type = type;
    const purpose = optionalEnum(PROPERTY_PURPOSE, body.purpose, "Destination");
    if (purpose) data.purpose = purpose;
    const status = optionalEnum(PROPERTY_STATUS, body.status, "Statut");
    if (status) data.status = status;
    const acquisitionMode = optionalEnum(ACQUISITION_MODES, body.acquisitionMode, "Mode d'acquisition");
    if (acquisitionMode) data.acquisitionMode = acquisitionMode;

    const boundedFields: [string, unknown, number][] = [
      ["reference", body.reference, 100],
      ["customType", body.customType, 100],
      ["address", body.address, 300],
      ["city", body.city, 100],
      ["description", body.description, 4000],
    ];
    for (const [f, v, max] of boundedFields) {
      if (v !== undefined) data[f] = bounded(v, max);
    }
    if (body.photoUrl !== undefined) {
      if (body.photoUrl === null || body.photoUrl === "") {
        data.photoUrl = null;
      } else if (!isSafePhotoRef(body.photoUrl)) {
        throw new BusinessError("Photo invalide (chemin local ou image png/jpeg/webp/gif attendu)");
      } else {
        data.photoUrl = body.photoUrl;
      }
    }
    if (body.ownerId !== undefined) {
      if (body.ownerId === null || body.ownerId === "") {
        data.ownerId = null;
      } else {
        const owner = await db.owner.findFirst({
          where: { id: String(body.ownerId), agencyId },
          select: { id: true },
        });
        if (!owner) throw new BusinessError("Propriétaire introuvable dans cette agence", 400);
        data.ownerId = owner.id;
      }
    }
    for (const f of ["areaSqm", "rooms", "level", "gpsLat", "gpsLng", "targetRent", "currentValue"]) {
      if (body[f] !== undefined) {
        if (body[f] === null || body[f] === "") {
          data[f] = null;
        } else {
          const n = Number(body[f]);
          if (!Number.isFinite(n)) {
            throw new BusinessError(`Valeur numérique invalide : ${f}`);
          }
          data[f] = n;
        }
      }
    }
    if (Object.keys(data).length === 0) {
      return NextResponse.json({ ok: true });
    }
    const updated = await db.property.updateMany({ where: { id, agencyId }, data: data as never });
    if (updated.count === 0) throw new BusinessError("Bien introuvable", 404);
    await writeAudit(db, {
      action: "UPDATE",
      entity: "Property",
      entityId: id,
      label: String(data.name ?? "Bien"),
      details: { fields: Object.keys(data) },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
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
    await transaction(db, async (tx) => {
      // Ordre respectant les clés étrangères : factures (→ paymentId) avant paiements,
      // paiements (→ dueId, invoiceId) avant échéances et baux.
      await tx.invoice.deleteMany({ where: { propertyId: id } });
      if (leaseIds.length) {
        await tx.payment.deleteMany({ where: { leaseId: { in: leaseIds } } });
        await tx.due.deleteMany({ where: { leaseId: { in: leaseIds } } });
        await tx.lease.deleteMany({ where: { id: { in: leaseIds } } });
      }
      // Les mouvements supprimés avec le bien restituent le solde de leur compte
      // (invariant : solde d'un compte = somme de ses mouvements) — helper unique.
      await deleteTxWithBalance(tx, { agencyId, propertyId: id });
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
