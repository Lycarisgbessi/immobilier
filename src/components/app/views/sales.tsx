"use client";

// ————— Ventes et plus-value — liste, fiche de détail, résultat global —————
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/client";
import type { SaleItem, SaleDetail } from "@/lib/types";
import { SALE_STATUS, SALE_STATUS_TONE, SALE_PAYMENT_MODES, COST_CATEGORIES, label } from "@/lib/constants";
import { fmtDate, fmtPct } from "@/lib/format";
import {
  KpiCard, PageHeader, SectionCard, Money, StatusBadge, inputCls,
} from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { Tag } from "lucide-react";
import { cn } from "@/lib/utils";

const CHAMPAGNE = "#b08d57";

type StatusFilter = "" | "LISTED" | "SOLD" | "CANCELLED";

export function SalesView() {
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>("");
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["sales"],
    queryFn: () => apiGet<{ sales: SaleItem[] }>("/api/sales"),
  });

  const sales = React.useMemo(() => data?.sales ?? [], [data]);
  const filtered = sales.filter((s) => !statusFilter || s.status === statusFilter);

  const sold = sales.filter((s) => s.status === "SOLD");
  const listed = sales.filter((s) => s.status === "LISTED");
  const gainTotal = sold.reduce((s, x) => s + (x.capitalGain ?? 0), 0);
  const salePriceTotal = sold.reduce((s, x) => s + x.salePrice, 0);

  // Rafraîchit la fiche ouverte après invalidation du cache
  React.useEffect(() => {
    if (selectedId && !sales.some((s) => s.id === selectedId)) setSelectedId(null);
  }, [sales, selectedId]);

  const columns: Column<SaleItem>[] = [
    {
      key: "property",
      label: "Bien",
      sortValue: (s) => s.propertyName,
      render: (s) => (
        <span>
          <span className="block font-medium leading-tight">{s.propertyName}</span>
          <span className="block text-[11.5px] text-muted-foreground">
            Mise en vente {s.listDate ? fmtDate(s.listDate) : "—"}
          </span>
        </span>
      ),
    },
    {
      key: "buyer",
      label: "Acheteur",
      sortValue: (s) => s.buyerName,
      render: (s) => (
        <span>
          <span className="block leading-tight">{s.buyerName}</span>
          {s.buyerPhone && (
            <span className="block text-[11.5px] text-muted-foreground">{s.buyerPhone}</span>
          )}
        </span>
      ),
    },
    {
      key: "listPrice",
      label: "Mise en vente",
      align: "right",
      hideBelow: "md",
      sortValue: (s) => s.listPrice ?? 0,
      render: (s) => <Money value={s.listPrice} short />,
    },
    {
      key: "salePrice",
      label: "Prix de vente",
      align: "right",
      sortValue: (s) => s.salePrice,
      render: (s) => <Money value={s.salePrice} short />,
    },
    {
      key: "saleDate",
      label: "Date de vente",
      sortValue: (s) => s.saleDate,
      render: (s) => (s.status === "SOLD" ? fmtDate(s.saleDate) : "—"),
    },
    {
      key: "fees",
      label: "Frais",
      align: "right",
      hideBelow: "lg",
      sortValue: (s) => s.fees,
      render: (s) => <Money value={s.fees} short />,
    },
    {
      key: "paymentMode",
      label: "Mode",
      align: "center",
      hideBelow: "md",
      sortValue: (s) => s.paymentMode,
      render: (s) => <span className="text-[12.5px]">{label(SALE_PAYMENT_MODES, s.paymentMode)}</span>,
    },
    {
      key: "capitalGain",
      label: "Plus-value",
      align: "right",
      sortValue: (s) => s.capitalGain ?? 0,
      render: (s) =>
        s.capitalGain != null ? (
          <span className="inline-flex flex-col items-end">
            <Money value={s.capitalGain} short colored />
            <span className="tnum text-[11px] text-muted-foreground">{fmtPct(s.capitalGainPct)}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "status",
      label: "Statut",
      align: "center",
      sortValue: (s) => s.status,
      render: (s) => (
        <StatusBadge label={label(SALE_STATUS, s.status)} tone={SALE_STATUS_TONE[s.status] ?? "neutral"} />
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ventes"
        subtitle="Mises en vente, cessions et analyse de la plus-value par bien"
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Biens vendus"
          value={<span className="tnum">{sold.length}</span>}
          hint={`${listed.length} bien${listed.length > 1 ? "s" : ""} actuellement en vente`}
          loading={isLoading}
        />
        <KpiCard
          label="Plus-value cumulée"
          value={<Money value={gainTotal} short colored />}
          hint="Somme des plus-values réalisées"
          tone={(gainTotal >= 0 ? "in" : "out")}
          loading={isLoading}
        />
        <KpiCard
          label="Prix de vente cumulés"
          value={<Money value={salePriceTotal} short />}
          hint="Cessions conclues"
          loading={isLoading}
        />
        <KpiCard
          label="Biens en vente"
          value={<span className="tnum">{listed.length}</span>}
          hint="Annonces actives"
          tone="accent"
          loading={isLoading}
        />
      </div>

      <SectionCard
        title="Opérations de vente"
        subtitle={`${filtered.length} opération${filtered.length > 1 ? "s" : ""} — cliquez sur une ligne pour la fiche de plus-value`}
        bodyClassName="p-4"
      >
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className={`"h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-44" text-[12.5px]`}
            aria-label="Filtrer par statut"
          >
            <option value="">Tous les statuts</option>
            <option value="LISTED">En vente</option>
            <option value="SOLD">Vendus</option>
            <option value="CANCELLED">Annulées</option>
          </select>
        </div>

        <DataTable
          rows={filtered}
          getId={(s) => s.id}
          columns={columns}
          loading={isLoading}
          onRowClick={(s) => setSelectedId(s.id)}
          searchable
          searchPlaceholder="Rechercher un bien ou un acheteur…"
          emptyIcon={Tag}
          emptyTitle="Aucune vente"
          emptyHint="La mise en vente d'un bien se fait depuis sa fiche, onglet Vente."
          initialSort={{ key: "saleDate", dir: "desc" }}
          pageSize={12}
        />
      </SectionCard>

      <SaleGainDialog saleId={selectedId} onClose={() => setSelectedId(null)} />
    </div>
  );
}

/* ————————————————————— Fiche de plus-value ————————————————————— */

function SaleGainDialog({
  saleId,
  onClose,
}: {
  saleId: string | null;
  onClose: () => void;
}) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ["sale", saleId],
    queryFn: () => apiGet<{ sale: SaleDetail }>(`/api/sales/${saleId}`),
    enabled: !!saleId,
  });

  return (
    <Dialog open={!!saleId} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogTitle className="sr-only">Fiche de plus-value</DialogTitle>
        {isLoading || !data ? (
          <div className="space-y-3 py-6">
            {isError ? (
              <p className="text-center text-[13.5px] text-destructive">
                Impossible de charger la fiche de plus-value.
              </p>
            ) : (
              Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="lux-skeleton h-10 rounded-md bg-secondary" style={{ opacity: 1 - i * 0.1 }} />
              ))
            )}
          </div>
        ) : (
          <GainDetail detail={{ ...data.sale, ...data }} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function GainDetail({ detail: d }: { detail: SaleDetail }) {
  const gainLineLabel = (raw: string) => {
    if (raw === "Charges d'exploitation cumulées" || raw === "Prix de vente" || raw === "Frais de vente") {
      return raw;
    }
    return label(COST_CATEGORIES, raw);
  };

  return (
    <div className="space-y-5">
      <DialogHeader>
        <DialogTitle className="font-display text-[24px] font-medium leading-tight">{d.propertyName}</DialogTitle>
        <DialogDescription>
          Vente à {d.buyerName}
          {d.status === "SOLD" ? ` — ${fmtDate(d.saleDate)}` : " — en cours de négociation"} ·
          détention {d.holdingMonths != null ? `${Math.round(d.holdingMonths)} mois` : "—"}
        </DialogDescription>
      </DialogHeader>

      <div className="overflow-hidden rounded-[10px] border">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b bg-secondary/70 text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">
              <th className="px-4 py-2.5 text-left">Élément</th>
              <th className="px-4 py-2.5 text-right">Montant</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {d.gainLines.map((l, i) => (
              <tr key={i}>
                <td className="px-4 py-2.5">{gainLineLabel(l.label)}</td>
                <td className={cn("tnum px-4 py-2.5 text-right", l.kind === "out" ? "text-destructive" : "money-in")}>
                  {l.kind === "out" ? "−" : "+"} <Money value={l.amount} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Récapitulatif */}
      <div className="overflow-hidden rounded-[10px] border">
        <table className="w-full text-[13px]">
          <tbody className="divide-y">
            <tr>
              <td className="px-4 py-2.5 text-muted-foreground">Coût total de détention</td>
              <td className="tnum px-4 py-2.5 text-right font-medium">
                <Money value={d.costOfOwnership} />
              </td>
            </tr>
            <tr>
              <td className="px-4 py-2.5">
                Plus-value
                {d.capitalGainPct != null && (
                  <span className="tnum ml-2 text-[11.5px] text-muted-foreground">{fmtPct(d.capitalGainPct)}</span>
                )}
              </td>
              <td className="tnum px-4 py-2.5 text-right">
                <Money value={d.capitalGain} colored className="font-medium" />
              </td>
            </tr>
            <tr>
              <td className="px-4 py-2.5 text-muted-foreground">Loyers encaissés (présentés à part)</td>
              <td className="tnum px-4 py-2.5 text-right">
                <Money value={d.rentsCollected} />
              </td>
            </tr>
            <tr style={{ borderTop: `2px solid ${CHAMPAGNE}` }}>
              <td className="px-4 py-3 font-semibold">Résultat global (plus-value + loyers)</td>
              <td className="tnum px-4 py-3 text-right">
                <span className={cn("font-display text-[19px] font-semibold tnum", (d.globalResult ?? 0) >= 0 ? "money-in" : "money-out")}>
                  <Money value={d.globalResult} />
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="text-[12.5px] leading-relaxed text-muted-foreground">
        La plus-value compare le prix de vente net des frais au coût total de détention (achat, frais
        d'acquisition, travaux et charges d'exploitation cumulées). Les loyers encaissés pendant la
        détention sont présentés séparément puis intégrés au résultat global.
        {d.notes ? ` ${d.notes}` : ""}
      </p>
    </div>
  );
}
