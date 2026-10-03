"use client";

// ————— Rapports — modèles prêts à l'emploi, exportables PDF et Excel (CSV) —————
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/client";
import type { Agency, DashboardData, LeaseItem, PropertyItem } from "@/lib/types";
import {
  LEASE_STATUS, DUE_STATUS, PROPERTY_TYPES, label,
} from "@/lib/constants";
import { fmtDate, fmtDateLong, fmtMoney, fmtPct, daysBetween } from "@/lib/format";
import { PageHeader, SkeletonRows } from "@/components/app/ui/bits";
import { InOutChart } from "@/components/app/ui/charts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  BarChart3, CalendarRange, FileSpreadsheet, Printer, Wallet, Landmark,
} from "lucide-react";
import { cn } from "@/lib/utils";

const CHAMPAGNE = "#b08d57";

/* ————— Export CSV (BOM UTF-8 pour Excel, séparateur ;) ————— */
function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => {
    const s = v == null ? "" : String(v);
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = "\ufeff" + rows.map((r) => r.map(esc).join(";")).join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

type ReportKey = "owner" | "rental" | "late" | "annual";

const MODELS: { key: ReportKey; title: string; description: string; icon: React.ComponentType<{ className?: string }> }[] = [
  {
    key: "owner",
    title: "Rapport propriétaire mensuel",
    description: "Synthèse du mois (loyers, charges, résultat net) et détail par bien sur douze mois glissants.",
    icon: Wallet,
  },
  {
    key: "rental",
    title: "État locatif",
    description: "Tous les baux en cours : locataire, loyer, dates de bail et statut d'occupation.",
    icon: CalendarRange,
  },
  {
    key: "late",
    title: "État des impayés",
    description: "Échéances en retard avec jours de retard et reste dû, prêtes pour une campagne de relance.",
    icon: Landmark,
  },
  {
    key: "annual",
    title: "Bilan annuel entrées / sorties",
    description: "Flux mensuels sur la période choisie : loyers, autres entrées, sorties et résultat net.",
    icon: BarChart3,
  },
];

export function ReportsView() {
  const [openReport, setOpenReport] = React.useState<ReportKey | null>(null);
  const [months, setMonths] = React.useState<12 | 6 | 3>(12);

  const { data: dash, isLoading: dashLoading } = useQuery({
    queryKey: ["reports-dashboard", months],
    queryFn: () => apiGet<DashboardData>(`/api/dashboard?months=${months}`),
  });
  const { data: propsData } = useQuery({
    queryKey: ["properties"],
    queryFn: () => apiGet<{ properties: PropertyItem[] }>("/api/properties"),
  });
  const { data: leasesData } = useQuery({
    queryKey: ["leases"],
    queryFn: () => apiGet<{ leases: LeaseItem[] }>("/api/leases"),
  });
  const { data: bootData } = useQuery({
    queryKey: ["bootstrap"],
    queryFn: () => apiGet<{ agency: Agency }>("/api/bootstrap"),
  });

  const agency = bootData?.agency;
  const properties = React.useMemo(() => (propsData?.properties ?? []).filter((p) => !p.parentId), [propsData]);
  const leases = leasesData?.leases ?? [];
  const lateDues = dash?.lateDues ?? [];

  const counts: Record<ReportKey, string> = {
    owner: `${properties.length} bien${properties.length > 1 ? "s" : ""}`,
    rental: `${leases.length} bail${leases.length > 1 ? "aux" : ""}`,
    late: `${lateDues.length} échéance${lateDues.length > 1 ? "s" : ""} en retard`,
    annual: `${months} mois analysés`,
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Rapports"
        subtitle="Modèles prêts à l'emploi, exportables en PDF et Excel"
        actions={
          <select
            value={months}
            onChange={(e) => setMonths(Number(e.target.value) as 12 | 6 | 3)}
            className="h-9 rounded-md border border-input bg-background px-3 text-[13px] focus-visible:border-primary/60 focus-visible:outline-none"
            aria-label="Période d'analyse"
          >
            <option value={12}>12 mois</option>
            <option value={6}>6 mois</option>
            <option value={3}>3 mois</option>
          </select>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {MODELS.map((m) => {
          const Icon = m.icon;
          return (
            <button
              key={m.key}
              onClick={() => setOpenReport(m.key)}
              className="group flex items-start gap-4 rounded-[14px] border bg-card p-5 text-left transition-all hover:border-primary/50 hover:shadow-[0_4px_16px_rgba(20,15,5,0.07)]"
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-[9px] bg-primary/10">
                <Icon className="size-5 text-primary" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-3">
                  <span className="font-display text-[19px] font-medium leading-tight">{m.title}</span>
                  <span className="shrink-0 text-[11.5px] text-muted-foreground">{counts[m.key]}</span>
                </span>
                <span className="mt-1 block text-[13px] leading-relaxed text-muted-foreground">{m.description}</span>
                <span className="mt-3 flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5">
                    <Printer className="size-3" /> PDF
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5">
                    <FileSpreadsheet className="size-3" /> Excel (CSV)
                  </span>
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {dashLoading && <SkeletonRows rows={3} />}

      {/* ————— Dialogues de rapports ————— */}
      <ReportShell open={openReport === "owner"} onClose={() => setOpenReport(null)} title="Rapport propriétaire mensuel">
        <OwnerReport agency={agency} dash={dash} properties={properties} months={months} />
      </ReportShell>
      <ReportShell open={openReport === "rental"} onClose={() => setOpenReport(null)} title="État locatif">
        <RentalReport agency={agency} leases={leases} />
      </ReportShell>
      <ReportShell open={openReport === "late"} onClose={() => setOpenReport(null)} title="État des impayés">
        <LateReport agency={agency} dash={dash} />
      </ReportShell>
      <ReportShell open={openReport === "annual"} onClose={() => setOpenReport(null)} title="Bilan entrées / sorties">
        <AnnualReport agency={agency} dash={dash} months={months} />
      </ReportShell>
    </div>
  );
}

/* ————— Coquille commune : dialogue + zone imprimable + exports ————— */
function ReportShell({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto p-0 sm:max-w-[920px] print:static! print:max-h-none! print:translate-x-0! print:translate-y-0! print:transform-none! print:overflow-visible! print:border-0! print:bg-transparent! print:p-0! print:shadow-none!">
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <div className="p-4 sm:p-6">
          {children}
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              <Printer className="size-4" /> Imprimer / PDF
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PaperHeader({ agency, title, hint }: { agency?: Agency; title: string; hint?: string }) {
  return (
    <div className="border-b-2 pb-4" style={{ borderColor: CHAMPAGNE }}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-display text-[24px] font-medium leading-tight">{title}</p>
          <p className="mt-0.5 text-[12px] text-neutral-500">
            {agency?.name ?? "Agence"}
            {agency?.address ? ` · ${agency.address}` : ""}
            {hint ? ` — ${hint}` : ""}
          </p>
        </div>
        <div
          className="flex size-11 shrink-0 items-center justify-center rounded-[8px] font-display text-[17px] font-semibold text-white"
          style={{ backgroundColor: CHAMPAGNE }}
          aria-hidden
        >
          {agency?.monogram ?? "D"}
        </div>
      </div>
    </div>
  );
}

const thCls = "px-3 py-2 text-left text-[10.5px] font-semibold uppercase tracking-[0.09em] text-neutral-400";
const tdCls = "px-3 py-2.5";

/* ————— a) Rapport propriétaire ————— */
function OwnerReport({
  agency,
  dash,
  properties,
  months,
}: {
  agency?: Agency;
  dash?: DashboardData;
  properties: PropertyItem[];
  months: 12 | 6 | 3;
}) {
  const k = dash?.kpis;
  const buildCsv = () => {
    const rows: (string | number | null | undefined)[][] = [
      ["Bien", "Type", "Locataire", "Loyers (12 m)", "Charges (12 m)", "Net (12 m)"],
      ...properties.map((p) => [
        p.name,
        label(PROPERTY_TYPES, p.type),
        p.activeLease?.tenantName ?? "",
        p.metrics.rents12m,
        p.metrics.charges12m,
        p.metrics.netResult12m,
      ]),
    ];
    downloadCsv("rapport-proprietaire.csv", rows);
  };

  return (
    <div>
      <div className="print-area mx-auto w-full max-w-[210mm] bg-white px-6 py-7 text-neutral-900 shadow-sm sm:px-9">
        <PaperHeader agency={agency} title="Rapport propriétaire mensuel" hint={fmtDateLong(new Date())} />

        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { l: "Loyers du mois", v: fmtMoney(k?.rentsMonth) },
            { l: "Charges du mois", v: fmtMoney(k?.chargesMonth) },
            { l: "Résultat net du mois", v: fmtMoney(k?.netResultMonth) },
            { l: "Taux d'occupation", v: fmtPct(k?.occupancyRate ?? null, 0) },
          ].map((x) => (
            <div key={x.l} className="rounded-[8px] border border-neutral-200 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-neutral-400">{x.l}</p>
              <p className="tnum mt-1 font-display text-[18px] font-medium">{x.v}</p>
            </div>
          ))}
        </div>

        <table className="mt-6 w-full border-collapse text-[12.5px]">
          <thead>
            <tr className="border-y border-neutral-300">
              <th className={thCls}>Bien</th>
              <th className={thCls}>Locataire</th>
              <th className={cn(thCls, "text-right")}>Loyers (12 m)</th>
              <th className={cn(thCls, "text-right")}>Charges (12 m)</th>
              <th className={cn(thCls, "text-right")}>Net (12 m)</th>
            </tr>
          </thead>
          <tbody>
            {properties.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-5 text-center text-neutral-400">Aucun bien en portefeuille</td>
              </tr>
            ) : (
              properties.map((p) => (
                <tr key={p.id} className="border-b border-neutral-100">
                  <td className={tdCls}>
                    <span className="font-medium">{p.name}</span>
                    <span className="block text-[11px] text-neutral-400">{label(PROPERTY_TYPES, p.type)}</span>
                  </td>
                  <td className={tdCls}>{p.activeLease?.tenantName ?? "—"}</td>
                  <td className={cn(tdCls, "tnum text-right")}>{fmtMoney(p.metrics.rents12m)}</td>
                  <td className={cn(tdCls, "tnum text-right text-neutral-600")}>{fmtMoney(p.metrics.charges12m)}</td>
                  <td className={cn(tdCls, "tnum text-right font-medium", p.metrics.netResult12m >= 0 ? "text-[#2f6b52]" : "text-[#a33b31]")}>
                    {fmtMoney(p.metrics.netResult12m)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        <p className="mt-3 text-[10.5px] text-neutral-400">
          Montants en francs guinéens (GNF). Période d'analyse : {months} mois.
        </p>
      </div>
      <div className="mt-4 flex justify-end">
        <Button size="sm" variant="outline" onClick={buildCsv}>
          <FileSpreadsheet className="size-4" /> Exporter CSV
        </Button>
      </div>
    </div>
  );
}

/* ————— b) État locatif ————— */
function RentalReport({ agency, leases }: { agency?: Agency; leases: LeaseItem[] }) {
  const buildCsv = () => {
    const rows: (string | number | null | undefined)[][] = [
      ["Bien", "Locataire", "Loyer mensuel", "Charges mensuelles", "Début de bail", "Fin de bail", "Statut"],
      ...leases.map((l) => [
        l.propertyName,
        l.tenantName,
        l.rentAmount,
        l.chargesAmount,
        fmtDate(l.startDate),
        fmtDate(l.endDate),
        label(LEASE_STATUS, l.status),
      ]),
    ];
    downloadCsv("etat-locatif.csv", rows);
  };

  return (
    <div>
      <div className="print-area mx-auto w-full max-w-[210mm] bg-white px-6 py-7 text-neutral-900 shadow-sm sm:px-9">
        <PaperHeader agency={agency} title="État locatif" hint={fmtDateLong(new Date())} />

        <table className="mt-5 w-full border-collapse text-[12.5px]">
          <thead>
            <tr className="border-y border-neutral-300">
              <th className={thCls}>Bien</th>
              <th className={thCls}>Locataire</th>
              <th className={cn(thCls, "text-right")}>Loyer</th>
              <th className={thCls}>Début</th>
              <th className={thCls}>Fin</th>
              <th className={thCls}>Statut</th>
            </tr>
          </thead>
          <tbody>
            {leases.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-5 text-center text-neutral-400">Aucun bail enregistré</td>
              </tr>
            ) : (
              leases.map((l) => (
                <tr key={l.id} className="border-b border-neutral-100">
                  <td className={cn(tdCls, "font-medium")}>{l.propertyName}</td>
                  <td className={tdCls}>{l.tenantName}</td>
                  <td className={cn(tdCls, "tnum text-right")}>
                    {fmtMoney(l.rentAmount)}
                    {l.chargesAmount > 0 && (
                      <span className="block text-[10.5px] text-neutral-400">+ {fmtMoney(l.chargesAmount)} charges</span>
                    )}
                  </td>
                  <td className={cn(tdCls, "tnum")}>{fmtDate(l.startDate)}</td>
                  <td className={cn(tdCls, "tnum")}>{fmtDate(l.endDate)}</td>
                  <td className={tdCls}>{label(LEASE_STATUS, l.status)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex justify-end">
        <Button size="sm" variant="outline" onClick={buildCsv}>
          <FileSpreadsheet className="size-4" /> Exporter CSV
        </Button>
      </div>
    </div>
  );
}

/* ————— c) État des impayés ————— */
function LateReport({ agency, dash }: { agency?: Agency; dash?: DashboardData }) {
  const late = dash?.lateDues ?? [];
  const total = late.reduce((s, d) => s + (d.amount - d.paidAmount), 0);

  const buildCsv = () => {
    const rows: (string | number | null | undefined)[][] = [
      ["Locataire", "Bien", "Échéance", "Jours de retard", "Reste dû", "Statut"],
      ...late.map((d) => [
        d.tenantName ?? "",
        d.propertyName ?? "",
        fmtDate(d.dueDate),
        daysBetween(new Date(d.dueDate), new Date()),
        d.amount - d.paidAmount,
        label(DUE_STATUS, d.status),
      ]),
      ["", "", "", "", total, ""],
    ];
    downloadCsv("etat-impayes.csv", rows);
  };

  return (
    <div>
      <div className="print-area mx-auto w-full max-w-[210mm] bg-white px-6 py-7 text-neutral-900 shadow-sm sm:px-9">
        <PaperHeader agency={agency} title="État des impayés" hint={fmtDateLong(new Date())} />

        <table className="mt-5 w-full border-collapse text-[12.5px]">
          <thead>
            <tr className="border-y border-neutral-300">
              <th className={thCls}>Locataire</th>
              <th className={thCls}>Bien</th>
              <th className={thCls}>Échéance</th>
              <th className={cn(thCls, "text-right")}>Retard</th>
              <th className={cn(thCls, "text-right")}>Reste dû</th>
              <th className={thCls}>Statut</th>
            </tr>
          </thead>
          <tbody>
            {late.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-5 text-center text-neutral-400">
                  Aucun impayé — toutes les échéances sont à jour.
                </td>
              </tr>
            ) : (
              late.map((d) => {
                const days = daysBetween(new Date(d.dueDate), new Date());
                return (
                  <tr key={d.id} className="border-b border-neutral-100">
                    <td className={cn(tdCls, "font-medium")}>{d.tenantName ?? "—"}</td>
                    <td className={tdCls}>{d.propertyName ?? "—"}</td>
                    <td className={cn(tdCls, "tnum")}>{fmtDate(d.dueDate)}</td>
                    <td className={cn(tdCls, "tnum text-right text-[#a33b31]")}>{days} j</td>
                    <td className={cn(tdCls, "tnum text-right font-medium")}>{fmtMoney(d.amount - d.paidAmount)}</td>
                    <td className={tdCls}>{label(DUE_STATUS, d.status)}</td>
                  </tr>
                );
              })
            )}
          </tbody>
          {late.length > 0 && (
            <tfoot>
              <tr className="border-t-2" style={{ borderColor: CHAMPAGNE }}>
                <td colSpan={4} className={cn(tdCls, "font-semibold")}>Total à recouvrer</td>
                <td className={cn(tdCls, "tnum text-right font-semibold")}>{fmtMoney(total)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <div className="mt-4 flex justify-end">
        <Button size="sm" variant="outline" onClick={buildCsv}>
          <FileSpreadsheet className="size-4" /> Exporter CSV
        </Button>
      </div>
    </div>
  );
}

/* ————— d) Bilan annuel entrées / sorties ————— */
function AnnualReport({ agency, dash, months }: { agency?: Agency; dash?: DashboardData; months: 12 | 6 | 3 }) {
  const series = dash?.series ?? [];
  const totals = series.reduce(
    (acc, s) => ({
      rents: acc.rents + s.rents,
      otherIn: acc.otherIn + s.otherIn,
      out: acc.out + s.out,
      net: acc.net + s.net,
    }),
    { rents: 0, otherIn: 0, out: 0, net: 0 }
  );

  const buildCsv = () => {
    const rows: (string | number | null | undefined)[][] = [
      ["Mois", "Loyers encaissés", "Autres entrées", "Sorties", "Résultat net"],
      ...series.map((s) => [s.label, s.rents, s.otherIn, s.out, s.net]),
      ["Total", totals.rents, totals.otherIn, totals.out, totals.net],
    ];
    downloadCsv(`bilan-entrees-sorties-${months}mois.csv`, rows);
  };

  return (
    <div>
      <div className="print-area mx-auto w-full max-w-[210mm] bg-white px-6 py-7 text-neutral-900 shadow-sm sm:px-9">
        <PaperHeader agency={agency} title="Bilan entrées / sorties" hint={`${months} derniers mois`} />

        {series.length > 0 ? (
          <div className="mt-4 [&_.recharts-wrapper]:text-neutral-600">
            <InOutChart data={series} height={230} />
          </div>
        ) : (
          <div className="flex h-[230px] items-center justify-center text-[13px] text-neutral-400">
            Aucun flux sur la période
          </div>
        )}

        <table className="mt-5 w-full border-collapse text-[12.5px]">
          <thead>
            <tr className="border-y border-neutral-300">
              <th className={thCls}>Mois</th>
              <th className={cn(thCls, "text-right")}>Loyers</th>
              <th className={cn(thCls, "text-right")}>Autres entrées</th>
              <th className={cn(thCls, "text-right")}>Sorties</th>
              <th className={cn(thCls, "text-right")}>Net</th>
            </tr>
          </thead>
          <tbody>
            {series.map((s) => (
              <tr key={s.month} className="border-b border-neutral-100">
                <td className={cn(tdCls, "font-medium")}>{s.label}</td>
                <td className={cn(tdCls, "tnum text-right text-[#2f6b52]")}>{s.rents ? fmtMoney(s.rents) : "—"}</td>
                <td className={cn(tdCls, "tnum text-right text-[#2f6b52]")}>{s.otherIn ? fmtMoney(s.otherIn) : "—"}</td>
                <td className={cn(tdCls, "tnum text-right text-[#a33b31]")}>{s.out ? fmtMoney(s.out) : "—"}</td>
                <td className={cn(tdCls, "tnum text-right font-medium")}>{fmtMoney(s.net)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2" style={{ borderColor: CHAMPAGNE }}>
              <td className={cn(tdCls, "font-semibold")}>Total période</td>
              <td className={cn(tdCls, "tnum text-right font-semibold")}>{fmtMoney(totals.rents)}</td>
              <td className={cn(tdCls, "tnum text-right font-semibold")}>{fmtMoney(totals.otherIn)}</td>
              <td className={cn(tdCls, "tnum text-right font-semibold")}>{fmtMoney(totals.out)}</td>
              <td className={cn(tdCls, "tnum text-right font-semibold", totals.net >= 0 ? "text-[#2f6b52]" : "text-[#a33b31]")}>
                {fmtMoney(totals.net)}
              </td>
            </tr>
          </tfoot>
        </table>
        <p className="mt-3 text-[10.5px] text-neutral-400">Montants en francs guinéens (GNF), hors plus-values de cession.</p>
      </div>
      <div className="mt-4 flex justify-end">
        <Button size="sm" variant="outline" onClick={buildCsv}>
          <FileSpreadsheet className="size-4" /> Exporter CSV
        </Button>
      </div>
    </div>
  );
}
