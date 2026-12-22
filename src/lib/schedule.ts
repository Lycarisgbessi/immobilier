// Moteur temporel — synchronisation des statuts d'échéances et régénération
// des échéanciers (baux TACIT) et des occurrences de charges récurrentes.
//
// Problème résolu (P0 « échéances figées ») : les statuts UPCOMING ne devenaient
// jamais LATE à la lecture, les baux à renouvellement tacite ne généraient pas
// d'échéances au-delà de leur date de fin, et les charges récurrentes s'arrêtaient
// à aujourd'hui + 3 mois. Ce module est appelé en tête des lectures principales
// (dues, dashboard, alerts, properties/[id]) et avant tout encaissement — il est
// idempotent (déduplication systématique) et ne bloque jamais la requête.
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

/** Plafond prudent d'échéances générées par appel (montée en puissance). */
const MAX_DUES_PER_RUN = 240;
/** Plafond prudent d'occurrences de charges générées par appel. */
const MAX_CHARGES_PER_RUN = 240;
/** Horizon de génération : aujourd'hui + 6 mois. */
const HORIZON_MONTHS = 6;

/** Minuit du jour (heure locale) — borne exclusive de « retard ». */
export function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Passe en LATE toutes les échéances UPCOMING dont la date est passée.
 * Les PARTIAL restent PARTIAL (statut déjà correct : payées partiellement
 * et échues). Idempotent — retourne le nombre d'échéances corrigées.
 */
export async function syncDueStatuses(agencyId: string): Promise<number> {
  try {
    const res = await db.due.updateMany({
      where: { agencyId, status: "UPCOMING", dueDate: { lt: startOfToday() } },
      data: { status: "LATE" },
    });
    return res.count;
  } catch (e) {
    console.error("[schedule] syncDueStatuses", e);
    return 0;
  }
}

/**
 * Régénère l'échéancier des baux ACTIFS à renouvellement TACIT dont la date de
 * fin approche ou est passée (endDate < aujourd'hui + 6 mois) : les échéances
 * suivantes sont créées depuis max(dernière échéance, endDate) + 1 période
 * jusqu'à endDate + 12 mois, en reprenant la logique de génération de
 * leases/route.ts (montant = rentAmount, périodicité mensuelle/trimestrielle/
 * annuelle, ancrage sur dueDay, statut LATE si passée / UPCOMING sinon).
 * Déduplication : une échéance existant déjà pour ce bail à cette date n'est
 * pas recréée. Retourne le nombre d'échéances créées.
 */
export async function regenerateLeaseSchedules(agencyId: string): Promise<number> {
  try {
    const today = startOfToday();
    const horizonLimit = new Date(today);
    horizonLimit.setMonth(horizonLimit.getMonth() + HORIZON_MONTHS);

    const leases = await db.lease.findMany({
      where: { agencyId, status: "ACTIVE", renewal: "TACIT", endDate: { lt: horizonLimit } },
    });
    if (!leases.length) return 0;

    let totalCreated = 0;
    for (const lease of leases) {
      if (totalCreated >= MAX_DUES_PER_RUN) break;
      const step = lease.frequency === "QUARTERLY" ? 3 : lease.frequency === "YEARLY" ? 12 : 1;

      // Dernière échéance existante du bail
      const lastDue = await db.due.findFirst({
        where: { leaseId: lease.id, agencyId },
        orderBy: { dueDate: "desc" },
        select: { dueDate: true },
      });
      // Point de départ : la première période APRÈS la dernière échéance connue
      // et après la fin du bail (tacite reconduction).
      const anchor = lastDue && lastDue.dueDate > lease.endDate ? lastDue.dueDate : lease.endDate;
      // Horizon : endDate + 12 mois (le bail continue au-delà, on prévoit un an)
      const horizon = new Date(lease.endDate);
      horizon.setMonth(horizon.getMonth() + 12);

      // Déduplication par (bail, date)
      const existing = await db.due.findMany({
        where: { leaseId: lease.id, agencyId },
        select: { dueDate: true },
      });
      const seen = new Set(existing.map((d) => d.dueDate.toDateString()));

      const duesData: Prisma.DueCreateManyInput[] = [];
      const cursor = new Date(anchor);
      cursor.setMonth(cursor.getMonth() + step);
      let guard = 0;
      while (cursor <= horizon && guard < 240 && totalCreated + duesData.length < MAX_DUES_PER_RUN) {
        const key = cursor.toDateString();
        if (!seen.has(key)) {
          seen.add(key);
          duesData.push({
            agencyId,
            leaseId: lease.id,
            propertyId: lease.propertyId,
            tenantId: lease.tenantId,
            dueDate: new Date(cursor),
            amount: lease.rentAmount,
            status: cursor < today ? "LATE" : "UPCOMING",
          });
        }
        cursor.setMonth(cursor.getMonth() + step);
        guard++;
      }
      if (duesData.length) {
        // skipDuplicates : deux régénérations concurrentes ne doublent pas les
        // échéances (contrainte @@unique([leaseId, dueDate]) en appui).
        // ⚠ Non supporté par SQLite (édition Bureau) → optionnel selon le provider.
        const skipDup = !/^file:/i.test(process.env.DATABASE_URL ?? "");
        const args = {
          data: duesData,
          ...(skipDup ? { skipDuplicates: true } : {}),
        } as any;
        const res = await db.due.createMany(args);
        totalCreated += res.count;
      }
    }
    return totalCreated;
  } catch (e) {
    console.error("[schedule] regenerateLeaseSchedules", e);
    return 0;
  }
}

/**
 * Étend l'horizon des charges récurrentes (frequency != ONE_TIME) à
 * aujourd'hui + 6 mois. Les occurrences d'une même récurrence sont regroupées
 * par (bien, libellé, catégorie, fréquence, montant) — chaque occurrence est
 * une Charge autonome dont le mouvement de trésorerie porte son propre refId —
 * et les occurrences manquantes sont créées depuis la plus récente + 1 période
 * jusqu'à l'horizon. Les occurrences régénérées (à venir) sont TO_PAY : elles
 * ne deviennent PAID qu'au règlement réel (PATCH), ce qui crée alors le
 * mouvement de trésorerie — pas de charge payée sans sortie de caisse.
 * Déduplication par (groupe, date). Retourne le nombre d'occurrences créées.
 */
export async function regenerateChargeOccurrences(agencyId: string): Promise<number> {
  try {
    const today = startOfToday();
    const horizon = new Date(today);
    horizon.setMonth(horizon.getMonth() + HORIZON_MONTHS);

    const charges = await db.charge.findMany({
      where: { agencyId, frequency: { not: "ONE_TIME" } },
      orderBy: { date: "asc" },
    });
    if (!charges.length) return 0;

    // Regroupement des occurrences par récurrence
    type Group = {
      template: (typeof charges)[number]; // l'occurrence la plus récente sert de gabarit
      dates: Set<string>;
      maxDate: Date;
    };
    const groups = new Map<string, Group>();
    for (const c of charges) {
      const key = [c.propertyId, c.label, c.category, c.frequency, c.amount, c.currency].join("||");
      const d = new Date(c.date);
      const g = groups.get(key);
      if (g) {
        g.dates.add(d.toDateString());
        if (d > g.maxDate) {
          g.maxDate = d;
          g.template = c;
        }
      } else {
        groups.set(key, { template: c, dates: new Set([d.toDateString()]), maxDate: d });
      }
    }

    let created = 0;
    for (const g of groups.values()) {
      if (created >= MAX_CHARGES_PER_RUN) break;
      const step =
        g.template.frequency === "QUARTERLY" ? 3 : g.template.frequency === "YEARLY" ? 12 : 1;
      if (g.maxDate >= horizon) continue; // horizon déjà couvert

      const cursor = new Date(g.maxDate);
      cursor.setMonth(cursor.getMonth() + step);
      const rows: Prisma.ChargeCreateManyInput[] = [];
      let guard = 0;
      while (cursor <= horizon && guard < 60 && created + rows.length < MAX_CHARGES_PER_RUN) {
        const key = cursor.toDateString();
        if (!g.dates.has(key)) {
          g.dates.add(key);
          rows.push({
            agencyId,
            propertyId: g.template.propertyId,
            category: g.template.category,
            label: g.template.label,
            amount: g.template.amount,
            currency: g.template.currency,
            rate: g.template.rate,
            frequency: g.template.frequency,
            date: new Date(cursor),
            paidBy: g.template.paidBy,
            rebillable: g.template.rebillable,
            status: "TO_PAY",
            supplier: g.template.supplier,
            budget: g.template.budget,
            notes: g.template.notes,
          });
        }
        cursor.setMonth(cursor.getMonth() + step);
        guard++;
      }
      if (rows.length) {
        const res = await db.charge.createMany({ data: rows });
        created += res.count;
      }
    }
    return created;
  } catch (e) {
    console.error("[schedule] regenerateChargeOccurrences", e);
    return 0;
  }
}

/**
 * Orchestration : synchronise les statuts puis régénère les échéanciers et les
 * occurrences de charges. Non bloquant : toute erreur est consignée et ignorée
 * afin de ne jamais empêcher la requête appelante (lecture ou encaissement).
 */
export async function runTemporalSync(agencyId: string): Promise<void> {
  try {
    const late = await syncDueStatuses(agencyId);
    if (late > 0) console.log(`[schedule] ${late} échéance(s) passée(s) en retard`);
    const dues = await regenerateLeaseSchedules(agencyId);
    if (dues > 0) console.log(`[schedule] ${dues} échéance(s) d'échéancier régénérée(s)`);
    const occ = await regenerateChargeOccurrences(agencyId);
    if (occ > 0) console.log(`[schedule] ${occ} occurrence(s) de charges récurrentes créée(s)`);
  } catch (e) {
    console.error("[schedule] runTemporalSync", e);
  }
}
