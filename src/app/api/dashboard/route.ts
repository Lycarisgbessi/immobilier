import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";
import { computeAllMetrics } from "@/lib/calc";
import { CHARGE_CATEGORIES } from "@/lib/constants";
import type { AlertItem, DueItem, DashboardData } from "@/lib/types";

const DAY = 86400000;

export async function GET(req: NextRequest) {
  try {
    const agencyId = await getAgencyId();
    const months = Math.min(24, Math.max(6, Number(req.nextUrl.searchParams.get("months")) || 12));
    const now = new Date();

    const [properties, costs, charges, dues, txs, docs, leases, tenants] = await Promise.all([
      db.property.findMany({ where: { agencyId } }),
      db.cost.findMany({ where: { agencyId } }),
      db.charge.findMany({ where: { agencyId } }),
      db.due.findMany({
        where: { agencyId },
        include: {
          lease: {
            select: { property: { select: { name: true } }, tenant: { select: { name: true } } },
          },
        },
      }),
      db.tx.findMany({ where: { agencyId, date: { gte: new Date(now.getTime() - 400 * DAY) } } }),
      db.doc.findMany({
        where: { agencyId, expiryDate: { not: null } },
        include: { property: { select: { name: true } } },
      }),
      db.lease.findMany({
        where: { agencyId, status: "ACTIVE" },
        include: { property: { select: { name: true } }, tenant: { select: { name: true } } },
      }),
      db.tenant.findMany({ where: { agencyId } }),
    ]);
    const bundle = await computeAllMetrics(agencyId);

    // KPI
    let investedTotal = 0;
    let portfolioValue = 0;
    let occupancySum = 0;
    let occupancyCount = 0;
    let soldCount = 0;
    for (const p of properties) {
      const m = bundle.metrics.get(p.id)!;
      if (p.parentId) continue; // consolidation au niveau racine
      investedTotal += m.costsTotal;
      portfolioValue += p.status === "SOLD" ? 0 : (p.currentValue ?? 0);
      if (p.status === "SOLD") soldCount++;
      if (m.occupancyRate != null) {
        occupancySum += m.occupancyRate * Math.max(1, m.unitCount);
        occupancyCount += Math.max(1, m.unitCount);
      }
    }
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const yearStart = new Date(now.getFullYear(), 0, 1);
    let rentsMonth = 0, chargesMonth = 0, rentsYear = 0, chargesYear = 0;
    for (const t of txs) {
      if (t.category === "LOYER") {
        if (t.date >= monthStart) rentsMonth += t.amount;
        if (t.date >= yearStart) rentsYear += t.amount;
      } else if (t.type === "OUT" && t.refType === "CHARGE") {
        if (t.date >= monthStart) chargesMonth += t.amount;
        if (t.date >= yearStart) chargesYear += t.amount;
      }
    }

    // Série mensuelle (12 derniers mois)
    const series: DashboardData["series"] = [];
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const next = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
      let rents = 0, otherIn = 0, out = 0;
      for (const t of txs) {
        if (t.date >= d && t.date < next) {
          if (t.type === "IN") {
            if (t.category === "LOYER") rents += t.amount;
            else otherIn += t.amount;
          } else out += t.amount;
        }
      }
      series.push({
        month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
        label: new Intl.DateTimeFormat("fr-FR", { month: "short", year: "2-digit" }).format(d),
        rents, otherIn, out, net: rents + otherIn - out,
      });
    }

    // Charges par catégorie (12 mois)
    const chargesByCat = new Map<string, number>();
    for (const c of charges) {
      if (c.date < new Date(now.getTime() - 365 * DAY)) continue;
      chargesByCat.set(c.category, (chargesByCat.get(c.category) ?? 0) + c.amount * (c.rate || 1));
    }
    const chargesByCategory = [...chargesByCat.entries()]
      .map(([category, amount]) => ({ category, label: CHARGE_CATEGORIES[category] ?? category, amount }))
      .sort((a, b) => b.amount - a.amount);

    // Classement des biens par résultat net 12 mois
    const ranking = properties
      .filter((p) => !p.parentId && p.status !== "SOLD")
      .map((p) => {
        const m = bundle.metrics.get(p.id)!;
        return {
          id: p.id, name: p.name, type: p.type,
          net12m: m.rents12m - m.charges12m,
          netYield: m.netYield,
        };
      })
      .sort((a, b) => b.net12m - a.net12m);

    // Échéances
    const mapDue = (d: (typeof dues)[number]): DueItem => ({
      id: d.id, leaseId: d.leaseId, propertyId: d.propertyId,
      propertyName: d.lease?.property?.name ?? null,
      tenantId: d.tenantId, tenantName: d.lease?.tenant?.name ?? null,
      dueDate: d.dueDate, amount: d.amount, paidAmount: d.paidAmount, status: d.status,
    });
    const in30 = new Date(now.getTime() + 30 * DAY);
    const upcomingDues = dues
      .filter((d) => d.status === "UPCOMING" && d.dueDate <= in30)
      .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())
      .slice(0, 8)
      .map(mapDue);
    const lateDues = dues
      .filter((d) => d.status === "LATE" || d.status === "PARTIAL")
      .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())
      .map(mapDue);

    // Alertes
    const alerts: AlertItem[] = [];
    const in60 = new Date(now.getTime() + 60 * DAY);
    for (const doc of docs) {
      if (!doc.expiryDate) continue;
      const exp = new Date(doc.expiryDate);
      if (exp < now) {
        alerts.push({
          id: `doc-${doc.id}`, kind: "DOC_EXPIRY", severity: "danger",
          title: "Document expiré", detail: `${doc.name} — ${doc.property?.name ?? "bien"}`,
          date: exp,
          link: doc.propertyId ? { view: "properties", id: doc.propertyId } : null,
        });
      } else if (exp <= in60) {
        alerts.push({
          id: `doc-${doc.id}`, kind: "DOC_EXPIRY", severity: "warning",
          title: "Document expirant bientôt", detail: `${doc.name} — ${doc.property?.name ?? "bien"}`,
          date: exp,
          link: doc.propertyId ? { view: "properties", id: doc.propertyId } : null,
        });
      }
    }
    const in90 = new Date(now.getTime() + 90 * DAY);
    for (const l of leases) {
      if (l.endDate <= in90) {
        alerts.push({
          id: `lease-${l.id}`, kind: "LEASE_END", severity: l.endDate < now ? "danger" : "warning",
          title: l.endDate < now ? "Bail arrivé à échéance" : "Fin de bail proche",
          detail: `${l.property?.name ?? "Bien"} — ${l.tenant?.name ?? "Locataire"}`,
          date: l.endDate,
          link: { view: "leases" },
        });
      }
    }
    const toPay = await db.charge.findMany({
      where: { agencyId, status: "TO_PAY" },
      include: { property: { select: { name: true } } },
    });
    for (const c of toPay) {
      alerts.push({
        id: `charge-${c.id}`, kind: "CHARGE_TO_PAY", severity: "warning",
        title: "Charge à régler", detail: `${c.label} — ${c.property?.name ?? ""}`,
        date: c.date,
        link: { view: "charges" },
      });
    }
    for (const d of lateDues.slice(0, 10)) {
      alerts.push({
        id: `due-${d.id}`, kind: "LATE_RENT", severity: "danger",
        title: d.status === "PARTIAL" ? "Loyer partiellement payé" : "Loyer en retard",
        detail: `${d.tenantName ?? "Locataire"} — ${d.propertyName ?? "Bien"}`,
        date: d.dueDate,
        link: { view: "rents" },
      });
    }

    // Vacance
    const vacancy: DashboardData["vacancy"] = [];
    for (const p of properties) {
      const m = bundle.metrics.get(p.id)!;
      if (p.parentId && !m._hasActiveLease && (p.purpose === "RENTAL" || p.targetRent)) {
        vacancy.push({
          id: p.id, name: p.name,
          targetRent: p.targetRent ?? null,
          vacantSince: p.createdAt.toISOString(),
        });
      }
    }

    const lateAmount = lateDues.reduce((s, d) => s + (d.amount - d.paidAmount), 0);
    const kpis = {
      investedTotal, portfolioValue,
      rentsMonth, rentsYear,
      chargesMonth, chargesYear,
      netResultMonth: rentsMonth - chargesMonth,
      netResultYear: rentsYear - chargesYear,
      occupancyRate: occupancyCount > 0 ? occupancySum / occupancyCount : null,
      lateAmount, lateCount: lateDues.length,
      soldCount,
    };

    return NextResponse.json({
      kpis, series, chargesByCategory, ranking,
      upcomingDues, lateDues: lateDues.slice(0, 12),
      alerts: alerts
        .sort((a, b) => (a.date?.getTime() ?? 0) - (b.date?.getTime() ?? 0))
        .slice(0, 20),
      vacancy,
    } satisfies DashboardData);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement du tableau de bord" }, { status: 500 });
  }
}
