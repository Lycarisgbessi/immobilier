"use client";

// ————— Liste des biens : vues tableau et cartes, filtres —————
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client";
import { useApp } from "@/lib/store";
import type { PropertyItem, Owner } from "@/lib/types";
import { PageHeader, SectionCard, Money, StatusBadge, EmptyState, inputCls, Percent } from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import { PropertyDetailPage } from "./property-detail";
import { PropertyCreateWizard } from "./property-create";
import {
  PROPERTY_TYPES, PROPERTY_STATUS, PROPERTY_STATUS_TONE, label,
} from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Building2, LayoutGrid, List, Plus, MapPin, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtPct } from "@/lib/format";

export function PropertiesView() {
  const { propertyId, setView, openCreate, createKind } = useApp();
  const wizardOpen = createKind === "property";

  if (propertyId) {
    return <PropertyDetailPage id={propertyId} onBack={() => setView("properties", { propertyId: null })} />;
  }
  if (wizardOpen) {
    return (
      <PropertyCreateWizard
        onDone={(id) => {
          openCreate(null);
          if (id) setView("properties", { propertyId: id });
        }}
      />
    );
  }
  return <PropertiesList onOpen={(id) => setView("properties", { propertyId: id })} />;
}

function PropertiesList({ onOpen }: { onOpen: (id: string) => void }) {
  const setView = useApp((s) => s.setView);
  const openCreate = useApp((s) => s.openCreate);
  const [mode, setMode] = React.useState<"table" | "cards">("table");
  const [typeFilter, setTypeFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [cityFilter, setCityFilter] = React.useState("");
  const [ownerFilter, setOwnerFilter] = React.useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["properties"],
    queryFn: () => apiGet<{ properties: PropertyItem[] }>("/api/properties"),
  });

  const { data: ownersData } = useQuery({
    queryKey: ["owners"],
    queryFn: () => apiGet<{ owners: Owner[] }>("/api/owners"),
  });

  const all = data?.properties ?? [];
  const roots = all.filter((p) => !p.parentId);
  const cities = [...new Set(all.map((p) => p.city).filter(Boolean))] as string[];

  const filtered = roots.filter(
    (p) =>
      (!typeFilter || p.type === typeFilter) &&
      (!statusFilter || p.status === statusFilter) &&
      (!cityFilter || p.city === cityFilter) &&
      (!ownerFilter || p.ownerName === ownerFilter)
  );

  const columns: Column<PropertyItem>[] = [
    {
      key: "name",
      label: "Bien",
      sortValue: (p) => p.name,
      render: (p) => (
        <div className="flex items-center gap-2.5">
          {p.photoUrl ? (
            <img src={p.photoUrl} alt="" className="size-9 shrink-0 rounded-md object-cover" />
          ) : (
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary">
              <Building2 className="size-4 text-muted-foreground" />
            </span>
          )}
          <span>
            <span className="block font-medium leading-tight">{p.name}</span>
            <span className="block text-[11.5px] text-muted-foreground">
              {label(PROPERTY_TYPES, p.type)}
              {p.city ? ` · ${p.city}` : ""}
              {p.metrics.unitCount ? ` · ${p.metrics.unitCount} unités` : ""}
            </span>
          </span>
        </div>
      ),
    },
    {
      key: "status",
      label: "Statut",
      align: "center",
      sortValue: (p) => p.status,
      render: (p) => <StatusBadge label={label(PROPERTY_STATUS, p.status)} tone={PROPERTY_STATUS_TONE[p.status] ?? "neutral"} />,
    },
    {
      key: "activeLease",
      label: "Locataire",
      hideBelow: "lg",
      sortValue: (p) => p.activeLease?.tenantName ?? "",
      render: (p) =>
        p.activeLease ? (
          <span>
            <span className="block leading-tight">{p.activeLease.tenantName}</span>
            <span className="block text-[11.5px] text-muted-foreground">{fmtShortRent(p.activeLease.rentAmount)}</span>
          </span>
        ) : p.metrics.occupancyRate != null ? (
          <span className="text-[12.5px] text-muted-foreground">
            {fmtPct(p.metrics.occupancyRate, 0)} occupé
          </span>
        ) : (
          "—"
        ),
    },
    {
      key: "costsTotal",
      label: "Coût de revient",
      align: "right",
      sortValue: (p) => p.metrics.costsTotal,
      render: (p) => <Money value={p.metrics.costsTotal} short />,
    },
    {
      key: "net12m",
      label: "Résultat net 12 m",
      align: "right",
      sortValue: (p) => p.metrics.netResult12m,
      render: (p) => <Money value={p.metrics.netResult12m} short colored />,
    },
    {
      key: "netYield",
      label: "Rendement net",
      align: "right",
      sortValue: (p) => p.metrics.netYield ?? -1,
      render: (p) => <Percent value={p.metrics.netYield} />,
    },
    {
      key: "capitalGain",
      label: "Plus-value",
      align: "right",
      hideBelow: "lg",
      sortValue: (p) => p.metrics.capitalGain ?? 0,
      render: (p) =>
        p.metrics.capitalGain != null ? <Money value={p.metrics.capitalGain} short colored /> : "—",
    },
    {
      key: "dossier",
      label: "Dossier",
      align: "right",
      hideBelow: "md",
      sortValue: (p) => p.metrics.dossierCompleteness,
      render: (p) => <span className="tnum text-[12.5px] text-muted-foreground">{p.metrics.dossierCompleteness} %</span>,
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Biens"
        subtitle={`${roots.length} bien${roots.length > 1 ? "s" : ""} — terrains, villas, immeubles, locaux`}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setView("tenants");
              }}
            >
              <Users className="size-4" /> Propriétaires
            </Button>
            <Button onClick={() => openCreate("property")}>
              <Plus className="size-4" /> Nouveau bien
            </Button>
          </>
        }
      />

      <SectionCard
        bodyClassName="p-4"
        actions={
          <div className="flex items-center gap-1 rounded-md border p-0.5">
            <button
              onClick={() => setMode("table")}
              className={cn("flex size-7 items-center justify-center rounded-sm transition-colors", mode === "table" ? "bg-secondary" : "text-muted-foreground")}
              aria-label="Vue tableau"
            >
              <List className="size-3.5" />
            </button>
            <button
              onClick={() => setMode("cards")}
              className={cn("flex size-7 items-center justify-center rounded-sm transition-colors", mode === "cards" ? "bg-secondary" : "text-muted-foreground")}
              aria-label="Vue cartes"
            >
              <LayoutGrid className="size-3.5" />
            </button>
          </div>
        }
      >
        {/* Filtres */}
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={`"h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-36" text-[12.5px]`}>
            <option value="">Tous les types</option>
            {Object.entries(PROPERTY_TYPES).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`"h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-44" text-[12.5px]`}>
            <option value="">Tous les statuts</option>
            {Object.entries(PROPERTY_STATUS).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
          <select value={cityFilter} onChange={(e) => setCityFilter(e.target.value)} className={`"h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-36" text-[12.5px]`}>
            <option value="">Toutes les villes</option>
            {cities.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)} className={`"h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-44" text-[12.5px]`}>
            <option value="">Tous les propriétaires</option>
            {ownersData?.owners.map((o) => (
              <option key={o.id} value={o.name}>{o.name}</option>
            ))}
          </select>
        </div>

        {mode === "table" ? (
          <DataTable
            rows={filtered}
            getId={(p) => p.id}
            loading={isLoading}
            onRowClick={(p) => onOpen(p.id)}
            searchable
            searchPlaceholder="Rechercher un bien…"
            emptyIcon={Building2}
            emptyTitle="Aucun bien"
            emptyHint="Créez votre premier bien — le nom et le type suffisent."
            emptyAction={
              <Button onClick={() => openCreate("property")}>
                <Plus className="size-4" /> Nouveau bien
              </Button>
            }
            columns={columns}
            initialSort={{ key: "net12m", dir: "desc" }}
            pageSize={10}
          />
        ) : (
          <PropertyCards properties={filtered} loading={isLoading} onOpen={onOpen} />
        )}
      </SectionCard>
    </div>
  );
}

function fmtShortRent(v: number) {
  return `${new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 }).format(v)} GNF/mois`;
}

function PropertyCards({
  properties, loading, onOpen,
}: {
  properties: PropertyItem[];
  loading: boolean;
  onOpen: (id: string) => void;
}) {
  if (loading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="lux-skeleton h-52 rounded-[10px] bg-secondary" />
        ))}
      </div>
    );
  }
  if (properties.length === 0) {
    return <EmptyState icon={Building2} title="Aucun bien pour ces filtres" />;
  }
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {properties.map((p) => (
        <button
          key={p.id}
          onClick={() => onOpen(p.id)}
          className="group overflow-hidden rounded-[10px] border bg-card text-left transition-all hover:shadow-[0_4px_16px_rgba(20,15,5,0.08)]"
        >
          <div className="relative h-36 bg-secondary">
            {p.photoUrl ? (
              <img src={p.photoUrl} alt={p.name} className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02]" />
            ) : (
              <div className="flex size-full items-center justify-center">
                <Building2 className="size-8 text-muted-foreground/40" />
              </div>
            )}
            <div className="absolute right-2 top-2">
              <StatusBadge label={label(PROPERTY_STATUS, p.status)} tone={PROPERTY_STATUS_TONE[p.status] ?? "neutral"} />
            </div>
          </div>
          <div className="p-4">
            <p className="font-display text-[18px] font-medium leading-tight">{p.name}</p>
            <p className="mt-0.5 flex items-center gap-1 text-[12px] text-muted-foreground">
              <MapPin className="size-3" />
              {[p.city ?? p.address, label(PROPERTY_TYPES, p.type)].filter(Boolean).join(" · ")}
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2 border-t pt-3 text-center">
              <div>
                <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">Coût</p>
                <p className="text-[13px] font-medium tnum">{fmtMoneyShortCard(p.metrics.costsTotal)}</p>
              </div>
              <div>
                <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">Net 12 m</p>
                <p className={cn("text-[13px] font-medium tnum", p.metrics.netResult12m >= 0 ? "money-in" : "money-out")}>
                  {fmtMoneyShortCard(p.metrics.netResult12m)}
                </p>
              </div>
              <div>
                <p className="text-[10.5px] uppercase tracking-wide text-muted-foreground">Rend. net</p>
                <p className="text-[13px] font-medium tnum">{fmtPct(p.metrics.netYield, 1)}</p>
              </div>
            </div>
          </div>
        </button>
      ))}
    </div>
  );
}

function fmtMoneyShortCard(v: number) {
  const abs = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  const f = new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 }).format(abs);
  return `${sign}${f} GNF`;
}
