import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getScope } from "@/lib/agency";
import { runTemporalSync } from "@/lib/schedule";
import type { AlertItem } from "@/lib/types";

const DAY = 86400000;

export async function GET() {
  try {
    const { agencyId, ownerId } = await getScope();
    // Moteur temporel : statuts d'échéances à jour avant génération des alertes
    await runTemporalSync(agencyId);
    const now = new Date();
    const in60 = new Date(now.getTime() + 60 * DAY);
    const in90 = new Date(now.getTime() + 90 * DAY);
    // Cloisonnement propriétaire : alertes limitées à ses biens
    const of = ownerId ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } } : {};

    const [lateDues, expiringDocs, endingLeases, chargesToPay] = await Promise.all([
      db.due.findMany({
        where: { agencyId, ...of, status: { in: ["LATE", "PARTIAL"] } },
        include: {
          lease: {
            select: { property: { select: { name: true } }, tenant: { select: { name: true } } },
          },
        },
        orderBy: { dueDate: "asc" },
      }),
      db.doc.findMany({
        where: { agencyId, ...of, expiryDate: { lte: in60 } },
        include: { property: { select: { name: true } } },
        orderBy: { expiryDate: "asc" },
      }),
      db.lease.findMany({
        where: { agencyId, ...of, status: "ACTIVE", endDate: { lte: in90 } },
        include: { property: { select: { name: true } }, tenant: { select: { name: true } } },
        orderBy: { endDate: "asc" },
      }),
      db.charge.findMany({
        where: { agencyId, ...of, status: "TO_PAY" },
        include: { property: { select: { name: true } } },
        orderBy: { date: "asc" },
      }),
    ]);

    const alerts: AlertItem[] = [];
    for (const d of lateDues) {
      alerts.push({
        id: `due-${d.id}`, kind: "LATE_RENT", severity: "danger",
        title: d.status === "PARTIAL" ? "Loyer partiellement payé" : "Loyer en retard",
        detail: `${d.lease?.tenant?.name ?? "Locataire"} — ${d.lease?.property?.name ?? "Bien"}`,
        date: d.dueDate.toISOString(), link: { view: "rents" },
      });
    }
    for (const doc of expiringDocs) {
      alerts.push({
        id: `doc-${doc.id}`, kind: "DOC_EXPIRY",
        severity: doc.expiryDate && doc.expiryDate < now ? "danger" : "warning",
        title: doc.expiryDate && doc.expiryDate < now ? "Document expiré" : "Document expirant",
        detail: `${doc.name} — ${doc.property?.name ?? "bien"}`,
        date: doc.expiryDate ? doc.expiryDate.toISOString() : null,
        link: doc.propertyId ? { view: "properties", id: doc.propertyId } : null,
      });
    }
    for (const l of endingLeases) {
      alerts.push({
        id: `lease-${l.id}`, kind: "LEASE_END", severity: "warning",
        title: "Fin de bail proche", detail: `${l.property?.name ?? "Bien"} — ${l.tenant?.name ?? ""}`,
        date: l.endDate.toISOString(), link: { view: "leases" },
      });
    }
    for (const c of chargesToPay) {
      alerts.push({
        id: `charge-${c.id}`, kind: "CHARGE_TO_PAY", severity: "warning",
        title: "Charge à régler", detail: `${c.label} — ${c.property?.name ?? ""}`,
        date: c.date.toISOString(), link: { view: "charges" },
      });
    }
    alerts.sort((a, b) => {
      const ta = a.date ? new Date(a.date).getTime() : 0;
      const tb = b.date ? new Date(b.date).getTime() : 0;
      return ta - tb;
    });
    return NextResponse.json({ alerts, count: alerts.length });
  } catch (e) {
    // Les alertes (retards, documents expirés) sont critiques : une erreur
    // serveur ne doit PAS se disguiser en « aucune alerte ».
    console.error("[alerts]", e);
    return NextResponse.json({ error: "Erreur de chargement des alertes" }, { status: 500 });
  }
}
