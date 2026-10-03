import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import type { AlertItem } from "@/lib/types";

const DAY = 86400000;

export async function GET() {
  try {
    const agencyId = await getAgencyId();
    const now = new Date();
    const in60 = new Date(now.getTime() + 60 * DAY);
    const in90 = new Date(now.getTime() + 90 * DAY);

    const [lateDues, expiringDocs, endingLeases, chargesToPay] = await Promise.all([
      db.due.findMany({
        where: { agencyId, status: { in: ["LATE", "PARTIAL"] } },
        include: {
          lease: {
            select: { property: { select: { name: true } }, tenant: { select: { name: true } } },
          },
        },
        orderBy: { dueDate: "asc" },
      }),
      db.doc.findMany({
        where: { agencyId, expiryDate: { lte: in60 } },
        include: { property: { select: { name: true } } },
        orderBy: { expiryDate: "asc" },
      }),
      db.lease.findMany({
        where: { agencyId, status: "ACTIVE", endDate: { lte: in90 } },
        include: { property: { select: { name: true } }, tenant: { select: { name: true } } },
        orderBy: { endDate: "asc" },
      }),
      db.charge.findMany({
        where: { agencyId, status: "TO_PAY" },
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
        date: d.dueDate, link: { view: "rents" },
      });
    }
    for (const doc of expiringDocs) {
      alerts.push({
        id: `doc-${doc.id}`, kind: "DOC_EXPIRY",
        severity: doc.expiryDate && doc.expiryDate < now ? "danger" : "warning",
        title: doc.expiryDate && doc.expiryDate < now ? "Document expiré" : "Document expirant",
        detail: `${doc.name} — ${doc.property?.name ?? "bien"}`,
        date: doc.expiryDate,
        link: doc.propertyId ? { view: "properties", id: doc.propertyId } : null,
      });
    }
    for (const l of endingLeases) {
      alerts.push({
        id: `lease-${l.id}`, kind: "LEASE_END", severity: "warning",
        title: "Fin de bail proche", detail: `${l.property?.name ?? "Bien"} — ${l.tenant?.name ?? ""}`,
        date: l.endDate, link: { view: "leases" },
      });
    }
    for (const c of chargesToPay) {
      alerts.push({
        id: `charge-${c.id}`, kind: "CHARGE_TO_PAY", severity: "warning",
        title: "Charge à régler", detail: `${c.label} — ${c.property?.name ?? ""}`,
        date: c.date, link: { view: "charges" },
      });
    }
    alerts.sort((a, b) => (a.date?.getTime() ?? 0) - (b.date?.getTime() ?? 0));
    return NextResponse.json({ alerts, count: alerts.length });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ alerts: [], count: 0 });
  }
}
