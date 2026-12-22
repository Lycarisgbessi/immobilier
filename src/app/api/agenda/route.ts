import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getScope } from "@/lib/agency";
import { runTemporalSync } from "@/lib/schedule";

/**
 * Mini-agenda : événements à venir sur N jours (défaut 30) —
 * échéances de loyers, mensualités de ventes, fins de baux, interventions
 * ouvertes, charges à payer, documents expirants. Cloisonné au périmètre
 * propriétaire le cas échéant.
 */
export async function GET(req: NextRequest) {
  try {
    const { agencyId, ownerId } = await getScope();
    await runTemporalSync(agencyId);

    const sp = req.nextUrl.searchParams;
    const days = Math.min(180, Math.max(1, parseInt(sp.get("days") ?? "30", 10) || 30));
    const now = new Date();
    const horizon = new Date(now.getTime() + days * 24 * 3600_000);
    // Les retards très anciens ne polluent pas l'agenda : fenêtre glissante de 90 j
    const lateFloor = new Date(now.getTime() - 90 * 24 * 3600_000);

    const ownerProp = ownerId
      ? { OR: [{ ownerId }, { parent: { ownerId } }] }
      : undefined;

    type Event = {
      id: string; kind: "RENT" | "SALE" | "LEASE_END" | "INCIDENT" | "CHARGE" | "DOC";
      date: string; label: string; amount?: number; severity?: string;
    };
    const events: Event[] = [];

    // Échéances de loyers (à venir, partielles et en retard)
    const dues = await db.due.findMany({
      where: {
        agencyId,
        status: { in: ["UPCOMING", "PARTIAL", "LATE"] },
        ...(ownerProp ? { lease: { property: ownerProp } } : {}),
      },
      include: {
        lease: {
          select: { tenant: { select: { name: true } }, property: { select: { name: true } } },
        },
      },
    });
    for (const d of dues) {
      if (d.dueDate > horizon) continue;
      if (d.status === "LATE") {
        // Retard : affiché seulement s'il date de moins de 90 jours
        if (d.dueDate < lateFloor) continue;
      } else if (d.dueDate < now) {
        continue;
      }
      const tenant = d.lease?.tenant?.name ?? "—";
      const property = d.lease?.property?.name ?? "—";
      events.push({
        id: d.id, kind: "RENT", date: d.dueDate.toISOString(),
        label: `Loyer ${tenant} — ${property}`,
        amount: Math.max(0, d.amount - d.paidAmount),
        severity: d.status === "LATE" ? "URGENT" : undefined,
      });
    }

    // Mensualités de ventes planifiées
    const installments = await db.saleInstallment.findMany({
      where: { agencyId, status: "PLANNED", ...(ownerProp ? { sale: { property: ownerProp } } : {}) },
      include: { sale: { select: { property: { select: { name: true } } } } },
    });
    for (const i of installments) {
      if (i.dueDate < now || i.dueDate > horizon) continue;
      events.push({
        id: i.id, kind: "SALE", date: i.dueDate.toISOString(),
        label: `Encaissement vente — ${i.sale.property?.name ?? "—"}`,
        amount: i.amount,
      });
    }

    // Fins de baux
    const leases = await db.lease.findMany({
      where: {
        agencyId, status: { in: ["ACTIVE", "TO_RENEW", "DRAFT"] },
        endDate: { lte: horizon }, ...(ownerProp ? { property: ownerProp } : {}),
      },
      include: { tenant: { select: { name: true } }, property: { select: { name: true } } },
    });
    for (const l of leases) {
      events.push({
        id: l.id, kind: "LEASE_END", date: l.endDate.toISOString(),
        label: `Fin de bail ${l.tenant?.name ?? "—"} — ${l.property?.name ?? "—"}`,
      });
    }

    // Interventions ouvertes (toutes, dès lors que déclarées avant l'horizon)
    const incidents = await db.incident.findMany({
      where: {
        agencyId, status: { in: ["OPEN", "IN_PROGRESS"] },
        reportedAt: { lte: horizon }, ...(ownerProp ? { property: ownerProp } : {}),
      },
    });
    for (const i of incidents) {
      events.push({
        id: i.id, kind: "INCIDENT", date: i.reportedAt.toISOString(),
        label: i.title, severity: i.severity,
      });
    }

    // Charges à payer
    const charges = await db.charge.findMany({
      where: {
        agencyId, status: "TO_PAY", date: { lte: horizon },
        ...(ownerProp ? { property: ownerProp } : {}),
      },
      include: { property: { select: { name: true } } },
    });
    for (const c of charges) {
      events.push({
        id: c.id, kind: "CHARGE", date: c.date.toISOString(),
        label: `Charge à payer — ${c.label}${c.property?.name ? ` (${c.property.name})` : ""}`,
        amount: c.amount,
      });
    }

    // Documents expirants
    const docs = await db.doc.findMany({
      where: {
        agencyId, expiryDate: { gte: now, lte: horizon },
        ...(ownerProp ? { property: ownerProp } : {}),
      },
      select: { id: true, name: true, expiryDate: true },
    });
    for (const d of docs) {
      events.push({
        id: d.id, kind: "DOC", date: d.expiryDate!.toISOString(),
        label: `Document expirant — ${d.name}`,
      });
    }

    events.sort((a, b) => a.date.localeCompare(b.date));
    return NextResponse.json({ events, days, generatedAt: now.toISOString() });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement de l'agenda" }, { status: 500 });
  }
}
