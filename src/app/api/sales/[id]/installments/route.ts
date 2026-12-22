import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getScope } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { parseFlexibleDate } from "@/lib/validate";

type Params = { params: Promise<{ id: string }> };

/** Échéancier d'encaissement d'une vente. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const { agencyId, ownerId } = await getScope();
    const sale = await db.sale.findFirst({
      where: { id, agencyId },
      include: { property: { select: { name: true, ownerId: true, parent: { select: { ownerId: true } } } } },
    });
    if (!sale) return NextResponse.json({ error: "Vente introuvable" }, { status: 404 });
    if (ownerId) {
      const scoped = sale.property.ownerId === ownerId || sale.property.parent?.ownerId === ownerId;
      if (!scoped) return NextResponse.json({ error: "Vente introuvable" }, { status: 404 });
    }
    const installments = await db.saleInstallment.findMany({
      where: { saleId: id, agencyId },
      orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
    });
    const paidTotal = installments.filter((i) => i.status === "PAID").reduce((s, i) => s + i.amount, 0);
    return NextResponse.json({
      installments,
      totals: {
        planned: installments.reduce((s, i) => s + i.amount, 0),
        paid: paidTotal,
        remaining: Math.max(0, sale.salePrice - paidTotal),
      },
      sale: { id: sale.id, salePrice: sale.salePrice, paymentMode: sale.paymentMode, propertyName: sale.property.name },
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement de l'échéancier" }, { status: 500 });
  }
}

/**
 * Échéancier d'encaissement d'une vente échelonnée :
 * - {mode:"generate", count?, monthlyAmount?, startDate?} : découpage du solde restant
 *   (prix de vente − échéances déjà planifiées) en mensualités égales ;
 * - {mode:"manual", dueDate, amount, label?} : ajout d'une échéance isolée.
 */
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isStaff(user.role)) {
      return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
    }
    const { id } = await params;
    const { agencyId } = await getScope();
    const sale = await db.sale.findFirst({
      where: { id, agencyId },
      include: { property: { select: { name: true } } },
    });
    if (!sale) return NextResponse.json({ error: "Vente introuvable" }, { status: 404 });

    const body = await req.json();
    const mode = body.mode === "manual" ? "manual" : "generate";

    if (mode === "manual") {
      const amount = Number(body.amount);
      const dueDate = parseFlexibleDate(body.dueDate);
      if (!Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json({ error: "Montant invalide" }, { status: 400 });
      }
      if (!dueDate || !Number.isFinite(dueDate.getTime())) {
        return NextResponse.json({ error: "Date d'échéance requise" }, { status: 400 });
      }
      const installment = await db.saleInstallment.create({
        data: {
          agencyId, saleId: id, dueDate, amount,
          label: typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, 120) : null,
        },
      });
      await writeAudit(db, {
        action: "CREATE",
        entity: "SaleInstallment",
        entityId: installment.id,
        label: `Échéance vente — ${sale.property.name}`,
        details: { amount, dueDate: dueDate.toISOString() },
      });
      return NextResponse.json({ id: installment.id }, { status: 201 });
    }

    // Génération automatique du plan de paiement sur le solde restant
    const existing = await db.saleInstallment.findMany({ where: { saleId: id, agencyId } });
    const planned = existing.reduce((s, i) => s + i.amount, 0);
    const remaining = sale.salePrice - planned;
    if (remaining <= 0) {
      return NextResponse.json(
        { error: "Le prix de vente est déjà entièrement planifié." },
        { status: 409 }
      );
    }

    const monthlyAmount = Number(body.monthlyAmount);
    let count = Number(body.count);
    let per: number;
    if (Number.isFinite(monthlyAmount) && monthlyAmount > 0) {
      count = Math.ceil(remaining / monthlyAmount);
      per = monthlyAmount;
    } else {
      if (!Number.isInteger(count) || count < 1 || count > 120) {
        return NextResponse.json({ error: "Nombre de mensualités invalide (1–120)" }, { status: 400 });
      }
      per = Math.round(remaining / count);
    }
    if (per <= 0) {
      return NextResponse.json({ error: "Mensualité trop faible" }, { status: 400 });
    }

    const startDate = parseFlexibleDate(body.startDate) ?? new Date();
    if (!Number.isFinite(startDate.getTime())) {
      return NextResponse.json({ error: "Date de départ invalide" }, { status: 400 });
    }

    const rows: { dueDate: Date; amount: number }[] = [];
    let left = remaining;
    for (let k = 0; k < count && left > 0; k++) {
      const dueDate = new Date(startDate);
      dueDate.setMonth(dueDate.getMonth() + k);
      const amount = Math.min(per, left);
      rows.push({ dueDate, amount });
      left -= amount;
    }
    await db.saleInstallment.createMany({
      data: rows.map((r) => ({ agencyId, saleId: id, dueDate: r.dueDate, amount: r.amount })),
    });
    await writeAudit(db, {
      action: "CREATE",
      entity: "SaleInstallment",
      label: `Échéancier vente — ${sale.property.name}`,
      details: { count: rows.length, total: remaining, monthly: per },
    });
    return NextResponse.json({ created: rows.length, total: remaining }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de création de l'échéancier" }, { status: 500 });
  }
}
