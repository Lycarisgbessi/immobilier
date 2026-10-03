import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { computeAllMetrics } from "@/lib/calc";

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
    const [sales, bundle] = await Promise.all([
      db.sale.findMany({
        where: { agencyId, ...(ownerId ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } } : {}) },
        orderBy: { saleDate: "desc" },
        include: { property: { select: { name: true } } },
      }),
      computeAllMetrics(agencyId),
    ]);
    return NextResponse.json({
      sales: sales.map((s) => {
        const m = bundle.metrics.get(s.propertyId);
        return {
          id: s.id, propertyId: s.propertyId, propertyName: s.property?.name ?? "—",
          buyerName: s.buyerName, buyerPhone: s.buyerPhone, buyerEmail: s.buyerEmail,
          listPrice: s.listPrice, listDate: s.listDate, salePrice: s.salePrice,
          saleDate: s.saleDate, fees: s.fees, paymentMode: s.paymentMode,
          status: s.status, notes: s.notes,
          capitalGain: m?.capitalGain ?? null,
          capitalGainPct: m?.capitalGainPct ?? null,
        };
      }),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

/** Mise en vente (status LISTED) ou vente réalisée (SOLD) */
export async function POST(req: NextRequest) {
  try {
    const guard = await requireStaff();
    if (guard) return guard;

    const agencyId = await getAgencyId();
    const body = await req.json();
    if (!body.propertyId || !body.buyerName) {
      return NextResponse.json({ error: "Bien et acheteur requis" }, { status: 400 });
    }
    const property = await db.property.findFirst({
      where: { id: body.propertyId, agencyId },
      select: { id: true },
    });
    if (!property) return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });
    const status = body.status || "SOLD";
    const salePrice = Number(body.salePrice);
    if (status === "SOLD" && (!Number.isFinite(salePrice) || salePrice <= 0)) {
      return NextResponse.json({ error: "Prix de vente requis" }, { status: 400 });
    }
    const saleData = {
      agencyId, propertyId: body.propertyId, buyerName: String(body.buyerName),
      buyerPhone: body.buyerPhone || null, buyerEmail: body.buyerEmail || null,
      listPrice: body.listPrice ? Number(body.listPrice) : null,
      listDate: body.listDate ? new Date(body.listDate) : null,
      salePrice: Number.isFinite(salePrice) ? salePrice : 0,
      saleDate: body.saleDate ? new Date(body.saleDate) : new Date(),
      fees: Number(body.fees) || 0,
      paymentMode: body.paymentMode || "CASH",
      status,
      notes: body.notes || null,
    };

    // Verrouillage de période : pas de vente (ni mouvement IN) datée avant lockedUntil
    try {
      await assertUnlocked(saleData.saleDate);
    } catch (e) {
      const lr = lockedResponse(e);
      if (lr) return lr;
      throw e;
    }

    const existing = await db.sale.findFirst({ where: { propertyId: body.propertyId, agencyId } });
    const prevStatus = existing?.status ?? null;
    let sale;
    if (existing) {
      sale = await db.sale.update({ where: { id: existing.id }, data: saleData });
    } else {
      sale = await db.sale.create({ data: saleData });
    }

    if (status === "SOLD") {
      await db.property.updateMany({
        where: { id: body.propertyId, agencyId },
        data: { status: "SOLD", purpose: "SALE" },
      });
      // Termine les baux actifs du bien
      const activeLeases = await db.lease.findMany({
        where: { propertyId: body.propertyId, agencyId, status: "ACTIVE" },
      });
      for (const l of activeLeases) {
        await db.lease.update({ where: { id: l.id }, data: { status: "ENDED" } });
        await db.due.deleteMany({ where: { leaseId: l.id, status: "UPCOMING", agencyId } });
      }
      // Mouvement financier — entrée du prix de vente. Une seule fois par vente
      // (ni à la création si LISTED, ni en double si déjà SOLD). Pour une vente
      // ÉCHELONNÉE (INSTALLMENTS), aucun Tx automatique : la trésorerie s'alimente
      // via l'échéancier d'encaissement (un Tx par mensualité encaissée).
      const wasSold = prevStatus === "SOLD";
      const paidInstallments = await db.saleInstallment.count({
        where: { saleId: sale.id, agencyId, status: "PAID" },
      });
      const existingTx = await db.tx.findFirst({
        where: { refType: "SALE", refId: sale.id, agencyId },
        select: { id: true },
      });
      if (!wasSold && !existingTx && saleData.paymentMode !== "INSTALLMENTS" && paidInstallments === 0) {
        await db.tx.create({
          data: {
            agencyId, propertyId: body.propertyId, accountId: body.accountId || null,
            type: "IN", category: "VENTE", label: `Prix de vente — ${body.propertyName ?? "bien"}`,
            amount: saleData.salePrice, currency: "GNF",
            date: saleData.saleDate, refType: "SALE", refId: sale.id,
          },
        });
      }
    } else if (status === "LISTED") {
      await db.property.updateMany({
        where: { id: body.propertyId, agencyId },
        data: { status: "FOR_SALE", purpose: "SALE" },
      });
    }

    await writeAudit(db, {
      action: existing ? "UPDATE" : "CREATE",
      entity: "Sale",
      entityId: sale.id,
      label: `${body.propertyName ?? "Bien"} — ${body.buyerName}`,
      details: { status, salePrice: saleData.salePrice, prevStatus },
    });

    return NextResponse.json({ id: sale.id }, { status: 201 });
  } catch (e) {
    const lr = lockedResponse(e);
    if (lr) return lr;
    console.error(e);
    return NextResponse.json({ error: "Erreur d'enregistrement" }, { status: 500 });
  }
}
