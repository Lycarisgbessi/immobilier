"use client";

// ————— Tableau de bord du portefeuille —————
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/client";
import { useApp, type ViewKey } from "@/lib/store";
import type { DashboardData } from "@/lib/types";
import { fmtMoney, fmtMoneyShort, fmtDate, fmtPct } from "@/lib/format";
import {
  KpiCard, PageHeader, SectionCard, Money, MoneyFx, StatusBadge, EmptyState, SkeletonCards, SkeletonRows,
} from "@/components/app/ui/bits";
import { InOutChart, CategoryPie, CompareBars } from "@/components/app/ui/charts";
import {
  Banknote, Building2, Sparkles,
  CalendarClock, FileSignature, FileWarning, FolderOpen, Receipt, Scale, Tag, Wrench,
} from "lucide-react";
import { DUE_STATUS, label } from "@/lib/constants";
import { cn } from "@/lib/utils";

export function DashboardView() {
  const setView = useApp((s) => s.setView);
  const openPalette = useApp((s) => s.openPalette);
  const period = useApp((s) => s.period);
  const { data, isLoading } = useQuery({
    queryKey: ["dashboard", period],
    queryFn: () => apiGet<DashboardData>(`/api/dashboard?months=${period}`),
  });

  const k = data?.kpis;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tableau de bord"
        subtitle={`Vue d'ensemble du portefeuille — ${period} derniers mois`}
        actions={
          <button
            onClick={() => setView("ai")}
            className="flex h-9 items-center gap-2 rounded-md border bg-card px-3.5 text-[13px] font-medium transition-colors hover:border-primary/50 hover:text-primary"
          >
            <Sparkles className="size-4 text-primary" />
            Demander à l'assistant
          </button>
        }
      />

      {/* KPI */}
      {isLoading || !data ? (
        <SkeletonCards count={6} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
          <KpiCard
            label="Valeur investie"
            value={<MoneyFx amount={k!.investedTotal} short />}
            hint={`Portefeuille estimé ${fmtMoneyShort(k!.portfolioValue)}`}
          />
          <KpiCard
            label="Loyers du mois"
            value={<MoneyFx amount={k!.rentsMonth} short tone="in" />}
            hint={`Année : ${fmtMoneyShort(k!.rentsYear)}`}
            tone="in"
          />
          <KpiCard
            label="Charges du mois"
            value={<MoneyFx amount={k!.chargesMonth} short tone="out" />}
            hint={`Année : ${fmtMoneyShort(k!.chargesYear)}`}
            tone="out"
          />
          <KpiCard
            label="Résultat net du mois"
            value={<MoneyFx amount={k!.netResultMonth} short tone={k!.netResultMonth >= 0 ? "in" : "out"} />}
            hint={`Année : ${fmtMoneyShort(k!.netResultYear)}`}
            tone={k!.netResultMonth >= 0 ? "in" : "out"}
          />
          <KpiCard
            label="Taux d'occupation"
            value={fmtPct(k!.occupancyRate, 0)}
            hint="Unités louées / exploitables"
          />
          <KpiCard
            label="Loyers impayés"
            value={<Money value={k!.lateAmount} short />}
            hint={`${k!.lateCount} échéance${k!.lateCount > 1 ? "s" : ""} en retard`}
            tone="out"
          />
        </div>
      )}

      {/* Graphique + répartition */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <SectionCard
          title="Entrées et sorties"
          subtitle="Loyers, autres entrées et sorties par mois"
          className="xl:col-span-2"
          actions={
            <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
              <span className="inline-flex size-2 rounded-full bg-chart-2" /> Loyers
              <span className="ml-2 inline-flex size-2 rounded-full bg-chart-1" /> Autres entrées
              <span className="ml-2 inline-flex size-2 rounded-full bg-chart-4" /> Sorties
            </div>
          }
          bodyClassName="p-3 pb-4"
        >
          {data ? <InOutChart data={data.series} /> : <SkeletonRows rows={5} />}
        </SectionCard>

        <SectionCard title="Répartition des charges" subtitle="12 derniers mois" bodyClassName="p-3">
          {data ? (
            <>
              <CategoryPie data={data.chargesByCategory.slice(0, 6)} />
              <ul className="mt-2 space-y-1.5 px-2 pb-2">
                {data.chargesByCategory.slice(0, 4).map((c) => (
                  <li key={c.category} className="flex items-center justify-between text-[12.5px]">
                    <span className="text-muted-foreground">{c.label}</span>
                    <Money value={c.amount} short />
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <SkeletonRows rows={5} />
          )}
        </SectionCard>
      </div>

      {/* Classement + échéances + alertes */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <SectionCard
          title="Classement par rentabilité"
          subtitle="Résultat net sur 12 mois (loyers − charges)"
          bodyClassName="p-3"
        >
          {data ? (
            data.ranking.length === 0 ? (
              <EmptyState icon={Building2} title="Aucun bien exploité" hint="Créez un bien et un bail pour voir la rentabilité." />
            ) : (
              <CompareBars
                data={data.ranking.slice(0, 6).map((r) => ({ name: r.name, value: r.net12m }))}
                height={280}
              />
            )
          ) : (
            <SkeletonRows rows={5} />
          )}
        </SectionCard>

        <SectionCard
          title="Échéances à venir"
          subtitle="30 prochains jours"
          actions={
            <button onClick={() => setView("rents")} className="text-[12.5px] text-primary hover:underline">
              Tout voir
            </button>
          }
          bodyClassName="p-0"
        >
          {data ? (
            data.upcomingDues.length === 0 ? (
              <EmptyState icon={CalendarClock} title="Aucune échéance proche" hint="Les prochains loyers apparaîtront ici." />
            ) : (
              <ul className="max-h-[280px] divide-y overflow-y-auto">
                {data.upcomingDues.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-3 px-5 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium">{d.tenantName}</p>
                      <p className="truncate text-[12px] text-muted-foreground">
                        {d.propertyName} · {fmtDate(d.dueDate)}
                      </p>
                    </div>
                    <Money value={d.amount} short />
                  </li>
                ))}
              </ul>
            )
          ) : (
            <div className="p-5"><SkeletonRows rows={4} /></div>
          )}
        </SectionCard>

        <SectionCard
          title="Alertes"
          subtitle="Retards, expirations, fin de baux"
          bodyClassName="p-0"
        >
          {data ? (
            data.alerts.length === 0 ? (
              <EmptyState icon={Scale} title="Aucune alerte" hint="Tout est en ordre." />
            ) : (
              <ul className="max-h-[280px] divide-y overflow-y-auto">
                {data.alerts.slice(0, 8).map((a) => (
                  <li key={a.id}>
                    <button
                      onClick={() => a.link && setView(a.link.view as never, { propertyId: a.link.id })}
                      className="flex w-full items-start gap-3 px-5 py-2.5 text-left transition-colors hover:bg-secondary/60"
                    >
                      {a.kind === "LATE_RENT" ? (
                        <Banknote className={cn("mt-0.5 size-4 shrink-0", a.severity === "danger" ? "text-destructive" : "text-warning")} />
                      ) : a.kind === "DOC_EXPIRY" ? (
                        <FileWarning className={cn("mt-0.5 size-4 shrink-0", a.severity === "danger" ? "text-destructive" : "text-warning")} />
                      ) : a.kind === "CHARGE_TO_PAY" ? (
                        <Receipt className="mt-0.5 size-4 shrink-0 text-warning" />
                      ) : (
                        <CalendarClock className="mt-0.5 size-4 shrink-0 text-warning" />
                      )}
                      <span className="min-w-0">
                        <span className="block text-[13px] font-medium">{a.title}</span>
                        <span className="block truncate text-[12px] text-muted-foreground">{a.detail}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <div className="p-5"><SkeletonRows rows={4} /></div>
          )}
        </SectionCard>

        {/* Mini-agenda : 30 prochains jours, toutes natures d'événements */}
        <AgendaCard onOpen={setView} />
      </div>

      {/* Impayés */}
      {data && data.lateDues.length > 0 && (
        <SectionCard
          title="Impayés à relancer"
          subtitle={`${data.kpis.lateCount} échéance(s) — ${fmtMoney(data.kpis.lateAmount)} en attente`}
          actions={
            <button onClick={() => setView("rents")} className="text-[12.5px] text-primary hover:underline">
              Gérer les relances
            </button>
          }
          bodyClassName="p-0"
        >
          <ul className="grid grid-cols-1 gap-0 divide-y sm:grid-cols-2 lg:grid-cols-3">
            {data.lateDues.slice(0, 6).map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium">{d.tenantName}</p>
                  <p className="truncate text-[12px] text-muted-foreground">
                    {d.propertyName} · échéance {fmtDate(d.dueDate)}
                  </p>
                </div>
                <div className="text-right">
                  <Money value={d.amount - d.paidAmount} colored />
                  <div className="mt-0.5">
                    <StatusBadge
                      label={label(DUE_STATUS, d.status)}
                      tone={d.status === "PARTIAL" ? "warning" : "danger"}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}
    </div>
  );
}

/* ————————————————————— Mini-agenda — 30 prochains jours ————————————————————— */

interface AgendaEvent {
  id: string;
  kind: "RENT" | "SALE" | "LEASE_END" | "INCIDENT" | "CHARGE" | "DOC";
  date: string;
  label: string;
  amount?: number;
  severity?: string;
}

const AGENDA_KIND: Record<
  AgendaEvent["kind"],
  { icon: React.ComponentType<{ className?: string }>; view: ViewKey }
> = {
  RENT: { icon: Banknote, view: "rents" },
  SALE: { icon: Tag, view: "sales" },
  LEASE_END: { icon: FileSignature, view: "leases" },
  INCIDENT: { icon: Wrench, view: "incidents" },
  CHARGE: { icon: Receipt, view: "charges" },
  DOC: { icon: FolderOpen, view: "documents" },
};

function isPastDay(date: string): boolean {
  const d = new Date(date);
  if (isNaN(d.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return d.getTime() < today.getTime();
}

/**
 * Carte agenda : ne doit jamais faire planter le tableau de bord.
 * En cas d'erreur API, la carte reste affichée avec un message discret.
 */
function AgendaCard({ onOpen }: { onOpen: (v: ViewKey) => void }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["agenda"],
    queryFn: () => apiGet<{ events: AgendaEvent[] }>("/api/agenda?days=30"),
    retry: 1,
  });
  const events = data?.events ?? [];

  return (
    <SectionCard
      title="Agenda — 30 jours"
      subtitle="Loyers, ventes, fins de baux, interventions, charges et documents à surveiller"
      className="xl:col-span-3"
      bodyClassName="p-0"
    >
      {isError ? (
        <p className="px-5 py-6 text-center text-[13px] text-muted-foreground">
          Agenda indisponible pour le moment.
        </p>
      ) : isLoading ? (
        <div className="p-5">
          <SkeletonRows rows={5} />
        </div>
      ) : events.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="Rien à signaler dans les 30 prochains jours"
          hint="Échéances, échéanciers de vente et échéances documentaires apparaîtront ici."
        />
      ) : (
        <ul className="max-h-80 divide-y overflow-y-auto">
          {events.map((e) => {
            const k = AGENDA_KIND[e.kind];
            const Icon = k?.icon ?? CalendarClock;
            const urgent = e.severity === "URGENT";
            const late = isPastDay(e.date);
            return (
              <li key={`${e.kind}-${e.id}`}>
                <button
                  onClick={() => k && onOpen(k.view)}
                  title={`Ouvrir la section associée — ${fmtDate(e.date)}`}
                  className={cn(
                    "flex w-full items-center gap-3 px-5 py-2.5 text-left transition-colors hover:bg-secondary/60",
                    late && "bg-destructive/5 hover:bg-destructive/10"
                  )}
                >
                  <span
                    className={cn(
                      "flex size-7 shrink-0 items-center justify-center rounded-full border bg-secondary/60",
                      urgent && "border-destructive/30 bg-destructive/10"
                    )}
                  >
                    <Icon
                      className={cn("size-3.5 text-muted-foreground", urgent && "text-destructive")}
                    />
                  </span>
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate text-[13px]",
                      urgent && "font-medium text-destructive"
                    )}
                  >
                    {e.label}
                  </span>
                  {e.amount != null && <Money value={e.amount} short />}
                  <span className="tnum shrink-0 text-[12px] text-muted-foreground">
                    {fmtDate(e.date)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}
