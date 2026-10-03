"use client";

// ————— Tableau de bord du portefeuille —————
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/client";
import { useApp } from "@/lib/store";
import type { DashboardData } from "@/lib/types";
import { fmtMoney, fmtMoneyShort, fmtDate, fmtPct } from "@/lib/format";
import {
  KpiCard, PageHeader, SectionCard, Money, StatusBadge, EmptyState, SkeletonCards, SkeletonRows,
} from "@/components/app/ui/bits";
import { InOutChart, CategoryPie, CompareBars } from "@/components/app/ui/charts";
import {
  Banknote, Building2, Sparkles,
  CalendarClock, FileWarning, Receipt, Scale,
} from "lucide-react";
import { DUE_STATUS, label } from "@/lib/constants";
import { cn } from "@/lib/utils";

export function DashboardView() {
  const setView = useApp((s) => s.setView);
  const openPalette = useApp((s) => s.openPalette);
  const { data, isLoading } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => apiGet<DashboardData>("/api/dashboard?months=12"),
  });

  const k = data?.kpis;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tableau de bord"
        subtitle="Vue d'ensemble du portefeuille — 12 derniers mois"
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
            value={<Money value={k!.investedTotal} short />}
            hint={`Portefeuille estimé ${fmtMoneyShort(k!.portfolioValue)}`}
          />
          <KpiCard
            label="Loyers du mois"
            value={<Money value={k!.rentsMonth} short />}
            hint={`Année : ${fmtMoneyShort(k!.rentsYear)}`}
            tone="in"
          />
          <KpiCard
            label="Charges du mois"
            value={<Money value={k!.chargesMonth} short />}
            hint={`Année : ${fmtMoneyShort(k!.chargesYear)}`}
            tone="out"
          />
          <KpiCard
            label="Résultat net du mois"
            value={<Money value={k!.netResultMonth} short colored />}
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
