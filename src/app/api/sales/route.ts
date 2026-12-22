import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { BusinessError } from "@/lib/errors";
import { optionalEnum, bounded, requirePositiveAmount, parseFlexibleDate } from "@/lib/validate";
import { transaction, createTxWithBalance } from "@/lib/treasury";
import { refreshParentRentalStatus } from "@/lib/property-status";
import { computeAllMetrics } from "@/lib/calc";
import { SALE_STATUS, SALE_PAYMENT_MODES } from "@/lib/constants";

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
    const buyerName = String(body.buyerName ?? "").trim().slice(0, 200);
    if (!body.propertyId || !buyerName) {
      throw new BusinessError("Bien et acheteur requis");
    }
    const property = await db.property.findFirst({
      where: { id: body.propertyId, agencyId },
      select: { id: true },
    });
    if (!property) throw new BusinessError("Bien introuvable", 404);
    const status = optionalEnum(SALE_STATUS, body.status, "Statut") ?? "SOLD";
    const paymentMode = optionalEnum(SALE_PAYMENT_MODES, body.paymentMode, "Mode de paiement") ?? "CASH";
    const salePrice = Number(body.salePrice);
    if (status === "SOLD" && (!Number.isFinite(salePrice) || salePrice <= 0)) {
      throw new BusinessError("Prix de vente requis");
    }
    const listPrice = body.listPrice != null && body.listPrice !== "" ? Number(body.listPrice) : null;
    if (listPrice != null && !Number.isFinite(listPrice)) {
      throw new BusinessError("Prix affiché invalide");
    }
    const saleData = {
      agencyId, propertyId: body.propertyId, buyerName,
      buyerPhone: bounded(body.buyerPhone, 40), buyerEmail: bounded(body.buyerEmail, 200),
      listPrice,
      listDate: parseFlexibleDate(body.listDate),
      salePrice: Number.isFinite(salePrice) ? salePrice : 0,
      saleDate: parseFlexibleDate(body.saleDate) ?? new Date(),
      fees: Math.max(0, Number(body.fees) || 0),
      paymentMode,
      status,
      notes: bounded(body.notes, 1000),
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
      // Garde exactitude : le nouveau prix ne peut pas être inférieur au total
      // déjà planifié dans l'échéancier (sur-planification incohérente).
      const planned = await db.saleInstallment.aggregate({
        where: { saleId: existing.id, agencyId },
        _sum: { amount: true },
      });
      const plannedTotal = planned._sum.amount ?? 0;
      if (saleData.salePrice > 0 && saleData.salePrice < plannedTotal) {
        throw new BusinessError(
          `Prix de vente incompatible : ${plannedTotal.toLocaleString("fr-FR")} GNF sont déjà planifiés dans l'échéancier. Annulez des échéances d'abord.`,
          409
        );
      }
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
      if (activeLeases.length) {
        await refreshParentRentalStatus(db, agencyId, body.propertyId);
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
        // Helper de trésorerie : compte validé dans l'agence + solde ajusté
        await transaction(db, (tx) =>
          createTxWithBalance(tx, {
            agencyId,
            propertyId: body.propertyId,
            accountId: body.accountId ? String(body.accountId) : null,
            type: "IN",
            category: "VENTE",
            label: `Prix de vente — ${bounded(body.propertyName, 200) ?? "bien"}`,
            amount: saleData.salePrice,
            currency: "GNF",
            date: saleData.saleDate,
            refType: "SALE",
            refId: sale.id,
          })
        );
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
    if (e instanceof BusinessError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error(e);
    return NextResponse.json({ error: "Erreur d'enregistrement" }, { status: 500 });
  }
}
