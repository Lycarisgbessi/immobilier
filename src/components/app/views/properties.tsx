"use client";

// ————— Liste des biens : vues tableau et cartes, filtres, création de propriétaire —————
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client";
import { toCsv, downloadCsv, parseCsv } from "@/lib/csv";
import { useApp } from "@/lib/store";
import type { PropertyItem, Owner, SessionUser } from "@/lib/types";
import { PageHeader, SectionCard, Money, StatusBadge, EmptyState, Field, inputCls, Percent, ProgressLux } from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import { PropertyDetailPage } from "./property-detail";
import { PropertyCreateWizard } from "./property-create";
import {
  OWNER_TYPES, PROPERTY_TYPES, PROPERTY_STATUS, PROPERTY_STATUS_TONE, PROPERTY_PURPOSE, ACQUISITION_MODES, label,
} from "@/lib/constants";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Building2, LayoutGrid, List, Plus, MapPin, Users, Download, Upload, Loader2 } from "lucide-react";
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
  const createKind = useApp((s) => s.createKind);
  const focusOwnerId = useApp((s) => s.ownerId);
  const [mode, setMode] = React.useState<"table" | "cards">("table");
  const [typeFilter, setTypeFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [cityFilter, setCityFilter] = React.useState("");
  const [ownerFilter, setOwnerFilter] = React.useState("");
  const [ownerOpen, setOwnerOpen] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["properties"],
    queryFn: () => apiGet<{ properties: PropertyItem[] }>("/api/properties"),
  });

  const { data: ownersData } = useQuery({
    queryKey: ["owners"],
    queryFn: () => apiGet<{ owners: Owner[] }>("/api/owners"),
  });

  const { data: sessionData } = useQuery({
    queryKey: ["session"],
    queryFn: () => apiGet<{ user: SessionUser | null }>("/api/auth/session"),
    staleTime: 30_000,
  });
  const canWrite = sessionData?.user?.isStaff !== false;

  // Intention globale « Nouveau propriétaire » (bouton Nouveau du shell ou palette)
  React.useEffect(() => {
    if (createKind === "owner") {
      setOwnerOpen(true);
      openCreate(null);
    }
  }, [createKind, openCreate]);

  // Focus propriétaire (palette de commandes) : applique le filtre correspondant
  React.useEffect(() => {
    if (!focusOwnerId) return;
    const owner = ownersData?.owners.find((o) => o.id === focusOwnerId);
    if (owner) setOwnerFilter(owner.name);
  }, [focusOwnerId, ownersData]);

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

  // Export CSV des biens affichés (filtres respectés) — visible pour tous, même OWNER en lecture
  function exportCsv() {
    if (filtered.length === 0) {
      toast.info("Aucun bien à exporter (vérifiez les filtres).");
      return;
    }
    const csv = toCsv(
      PROPERTY_CSV_HEADERS,
      filtered.map((p) => [
        p.name,
        p.reference ?? "",
        label(PROPERTY_TYPES, p.type),
        p.address ?? "",
        p.city ?? "",
        p.areaSqm ?? "",
        p.rooms ?? "",
        label(PROPERTY_PURPOSE, p.purpose),
        label(PROPERTY_STATUS, p.status),
        p.ownerName ?? "",
        p.targetRent ?? "",
        p.metrics.currentValue ?? "",
      ])
    );
    downloadCsv(`biens-${ymdStamp()}.csv`, csv);
    toast.success(`Export CSV téléchargé — ${filtered.length} bien${filtered.length > 1 ? "s" : ""}`);
  }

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
            <Button variant="outline" onClick={exportCsv} aria-label="Exporter les biens en CSV">
              <Download className="size-4" /> Exporter CSV
            </Button>
            {canWrite && (
              <Button variant="outline" onClick={() => setImportOpen(true)} aria-label="Importer des biens depuis un CSV">
                <Upload className="size-4" /> Importer CSV
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => {
                setView("tenants");
              }}
            >
              <Users className="size-4" /> Locataires
            </Button>
            {canWrite && (
              <Button onClick={() => openCreate("property")}>
                <Plus className="size-4" /> Nouveau bien
              </Button>
            )}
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
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={`h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-36 text-[12.5px]`}>
            <option value="">Tous les types</option>
            {Object.entries(PROPERTY_TYPES).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-44 text-[12.5px]`}>
            <option value="">Tous les statuts</option>
            {Object.entries(PROPERTY_STATUS).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
          <select value={cityFilter} onChange={(e) => setCityFilter(e.target.value)} className={`h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-36 text-[12.5px]`}>
            <option value="">Toutes les villes</option>
            {cities.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)} className={`h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-44 text-[12.5px]`}>
            <option value="">Tous les propriétaires</option>
            {ownersData?.owners.map((o) => (
              <option key={o.id} value={o.name}>{o.name}</option>
            ))}
          </select>
          {canWrite && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 rounded-md px-2.5 text-[12.5px]"
              onClick={() => setOwnerOpen(true)}
            >
              <Plus className="size-3.5" /> Nouveau propriétaire
            </Button>
          )}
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

      <OwnerCreateDialog open={ownerOpen} onOpenChange={setOwnerOpen} />
      {canWrite && <CsvImportDialog open={importOpen} onOpenChange={setImportOpen} />}
    </div>
  );
}

/* ————— Dialog de création d'un propriétaire ————— */
function OwnerCreateDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = React.useState({
    name: "",
    type: "INDIVIDUAL",
    email: "",
    phone: "",
    address: "",
    notes: "",
  });
  const [busy, setBusy] = React.useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function save() {
    if (!form.name.trim()) {
      toast.error("Le nom du propriétaire est requis.");
      return;
    }
    setBusy(true);
    try {
      await apiPost<{ id: string }>("/api/owners", {
        name: form.name.trim(),
        type: form.type,
        email: form.email.trim() || undefined,
        phone: form.phone.trim() || undefined,
        address: form.address.trim() || undefined,
        notes: form.notes.trim() || undefined,
      });
      toast.success("Propriétaire créé");
      onOpenChange(false);
      setForm({ name: "", type: "INDIVIDUAL", email: "", phone: "", address: "", notes: "" });
      await Promise.all(
        [["owners"], ["properties"], ["bootstrap"]].map((key) =>
          qc.invalidateQueries({ queryKey: key })
        )
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Création impossible");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Nouveau propriétaire</DialogTitle>
          <DialogDescription>
            Personne physique ou entreprise disposant de biens dans le portefeuille.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Nom" required className="col-span-2">
            <input
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              className={inputCls}
              placeholder="Ex. Ousmane Keïta ou SCI Kagna"
            />
          </Field>
          <Field label="Type">
            <select value={form.type} onChange={(e) => set("type", e.target.value)} className={inputCls} aria-label="Type de propriétaire">
              {Object.entries(OWNER_TYPES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="Téléphone">
            <input
              value={form.phone}
              onChange={(e) => set("phone", e.target.value)}
              className={inputCls}
              placeholder="+224 622 00 00 00"
            />
          </Field>
          <Field label="Email">
            <input
              type="email"
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
              className={inputCls}
              placeholder="contact@exemple.gn"
            />
          </Field>
          <Field label="Adresse">
            <input
              value={form.address}
              onChange={(e) => set("address", e.target.value)}
              className={inputCls}
              placeholder="Kaloum, rue KA 012, Conakry"
            />
          </Field>
          <Field label="Notes" optional className="col-span-2">
            <textarea
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              className={`${inputCls} h-16 py-2`}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>Annuler</Button>
          <Button onClick={save} disabled={busy}>{busy ? "Création…" : "Créer le propriétaire"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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

/* ————— CSV : en-têtes, alias d'import (sans accents/casse) et dialog d'import ————— */

const PROPERTY_CSV_HEADERS = [
  "Nom", "Référence", "Type", "Adresse", "Ville", "Surface (m²)", "Pièces",
  "Usage", "Statut", "Propriétaire", "Loyer cible", "Valeur actuelle",
];

const PROPERTY_ALIASES = {
  name: ["nom", "name", "libelle", "designation", "titre", "intitule"],
  reference: ["reference", "ref"],
  type: ["type", "typedebien", "categorie", "nature"],
  customType: ["typepersonnalise", "typelivre", "customtype", "typelibre"],
  address: ["adresse", "address", "quartier"],
  city: ["ville", "city", "commune"],
  areaSqm: ["surface", "superficie", "surfacem", "surfacem2", "areamsq"],
  rooms: ["pieces", "nbpieces", "nombredepieces", "rooms"],
  description: ["description", "desc", "details", "commentaire"],
  purpose: ["usage", "purpose", "destination", "affectation", "usageprevu"],
  status: ["statut", "status", "etat"],
  acquisitionMode: ["acquisition", "modeacquisition", "modedacquisition", "origine"],
  targetRent: ["loyercible", "targetrent", "loyersouhaite", "loyer"],
  currentValue: ["valeuractuelle", "currentvalue", "valeur", "estimation", "valeurestimee"],
  owner: ["proprietaire", "owner", "ownername", "nomduproprietaire"],
} as const;

/** aaaammjj pour les noms de fichiers d'export */
function ymdStamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

/** Normalise une clé : minuscules, sans accents, sans ponctuation (aligné sur parseCsv) */
function normKey(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

/** Premier champ renseigné parmi les alias d'en-tête */
function pick(row: Record<string, string>, aliases: readonly string[]): string {
  for (const a of aliases) {
    const v = row[a];
    if (v && v.trim()) return v.trim();
  }
  return "";
}

/** Nombre tolérant : espaces insécables et virgule décimale — null si illisible */
function toNumber(v: string): number | null {
  const n = Number(v.replace(/[\s\u00A0\u202F]/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** Accepte la clé d'énum OU son libellé français, sinon repli */
function resolveEnum(raw: string, map: Record<string, string>, fallback: string): string {
  const u = normKey(raw);
  if (!u) return fallback;
  const byKey = Object.keys(map).find((k) => normKey(k) === u);
  if (byKey) return byKey;
  const byLabel = Object.entries(map).find(([, l]) => normKey(l) === u);
  return byLabel ? byLabel[0] : fallback;
}

/** Retire les champs vides/null avant l'envoi */
function cleanBody(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue;
    if (typeof v === "string" && !v.trim()) continue;
    out[k] = v;
  }
  return out;
}

interface PropertyImportRow {
  line: number;
  name: string;
  city: string;
  typeLabel: string;
  statusLabel: string;
  errors: string[];
  payload: {
    name: string; type: string; purpose: string; status: string; ownerName: string;
    reference?: string; customType?: string; address?: string; city?: string;
    areaSqm?: number; rooms?: number; description?: string; acquisitionMode?: string;
    targetRent?: number; currentValue?: number;
  } | null;
}

function validatePropertyRow(row: Record<string, string>, line: number): PropertyImportRow {
  const errors: string[] = [];
  const get = (aliases: readonly string[]) => pick(row, aliases);

  const name = get(PROPERTY_ALIASES.name);
  if (!name) errors.push("Nom requis");

  const areaSqmRaw = get(PROPERTY_ALIASES.areaSqm);
  let areaSqm: number | undefined;
  if (areaSqmRaw) {
    const n = toNumber(areaSqmRaw);
    if (n == null) errors.push("Surface (m²) non numérique");
    else areaSqm = n;
  }

  const roomsRaw = get(PROPERTY_ALIASES.rooms);
  let rooms: number | undefined;
  if (roomsRaw) {
    const n = toNumber(roomsRaw);
    if (n == null) errors.push("Pièces non numérique");
    else rooms = Math.round(n);
  }

  const targetRent = toNumber(get(PROPERTY_ALIASES.targetRent)) ?? undefined;
  const currentValue = toNumber(get(PROPERTY_ALIASES.currentValue)) ?? undefined;

  const type = resolveEnum(get(PROPERTY_ALIASES.type), PROPERTY_TYPES, "APARTMENT");
  const purpose = resolveEnum(get(PROPERTY_ALIASES.purpose), PROPERTY_PURPOSE, "PENDING");
  const status = resolveEnum(get(PROPERTY_ALIASES.status), PROPERTY_STATUS, "AVAILABLE");
  const acqRaw = get(PROPERTY_ALIASES.acquisitionMode);
  const acquisitionMode = acqRaw ? resolveEnum(acqRaw, ACQUISITION_MODES, "") || undefined : undefined;

  return {
    line,
    name,
    city: get(PROPERTY_ALIASES.city),
    typeLabel: label(PROPERTY_TYPES, type),
    statusLabel: label(PROPERTY_STATUS, status),
    errors,
    payload: errors.length
      ? null
      : {
          name,
          type,
          purpose,
          status,
          ownerName: get(PROPERTY_ALIASES.owner),
          reference: get(PROPERTY_ALIASES.reference) || undefined,
          customType: get(PROPERTY_ALIASES.customType) || undefined,
          address: get(PROPERTY_ALIASES.address) || undefined,
          city: get(PROPERTY_ALIASES.city) || undefined,
          areaSqm,
          rooms,
          description: get(PROPERTY_ALIASES.description) || undefined,
          acquisitionMode,
          targetRent,
          currentValue,
        },
  };
}

function CsvImportDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = React.useState("");
  const [rows, setRows] = React.useState<PropertyImportRow[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState({ done: 0, total: 0 });

  // Propriétaires : résolution « Propriétaire » (nom) → ownerId quand le nom correspond
  const { data: ownersData } = useQuery({
    queryKey: ["owners"],
    queryFn: () => apiGet<{ owners: Owner[] }>("/api/owners"),
    enabled: open,
  });

  React.useEffect(() => {
    if (!open) {
      setRows(null);
      setFileName("");
      setProgress({ done: 0, total: 0 });
      if (fileRef.current) fileRef.current.value = "";
    }
  }, [open]);

  function downloadTemplate() {
    const csv = toCsv(PROPERTY_CSV_HEADERS, [
      ["Résidence Kipé", "REF-001", "APARTMENT", "Rue KA 012, Kaloum", "Conakry", "120", "4", "RENTAL", "AVAILABLE", "", "3500000", "250000000"],
      ["Terrain Kouria", "REF-002", "LAND", "Kouria", "Kindia", "800", "", "SALE", "FOR_SALE", "", "", "45000000"],
    ]);
    downloadCsv("modele-biens.csv", csv);
    toast.info("Modèle téléchargé — conservez la ligne d'en-têtes telle quelle.");
  }

  function pickFile(f: File | null) {
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseCsv(String(reader.result));
        if (parsed.length === 0) {
          toast.error("Fichier vide ou illisible — utilisez le modèle comme base.");
          setRows(null);
          return;
        }
        setFileName(f.name);
        setRows(parsed.map((data, i) => validatePropertyRow(data, i + 2)));
      } catch {
        toast.error("Lecture du fichier impossible.");
      }
    };
    reader.onerror = () => toast.error("Lecture du fichier impossible.");
    reader.readAsText(f, "utf-8");
  }

  const valid = rows?.filter((r) => r.payload) ?? [];
  const invalid = rows ? rows.length - valid.length : 0;

  async function runImport() {
    if (valid.length === 0) return;
    setBusy(true);
    setProgress({ done: 0, total: valid.length });
    const ownerMap = new Map((ownersData?.owners ?? []).map((o) => [normKey(o.name), o.id]));
    let ok = 0;
    let fail = 0;
    for (const r of valid) {
      if (!r.payload) continue;
      const { ownerName, ...rest } = r.payload;
      const ownerId = ownerName ? ownerMap.get(normKey(ownerName)) : undefined;
      try {
        await apiPost<{ id: string }>("/api/properties", cleanBody({ ...rest, ownerId }));
        ok++;
      } catch (e) {
        fail++;
        toast.error(`Ligne ${r.line} — ${e instanceof Error ? e.message : "échec de l'import"}`);
      }
      setProgress((p) => ({ ...p, done: p.done + 1 }));
    }
    setBusy(false);
    await qc.invalidateQueries({ queryKey: ["properties"] });
    if (fail === 0) toast.success(`${ok} bien${ok > 1 ? "s" : ""} importé${ok > 1 ? "s" : ""}`);
    else toast.info(`Import terminé — ${ok} succès, ${fail} échec${fail > 1 ? "s" : ""}`);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Importer des biens (CSV)</DialogTitle>
          <DialogDescription>
            Chaque ligne valide crée un bien — les types, usages et statuts inconnus prennent leurs valeurs par défaut.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* 1. Modèle */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-secondary/40 px-3 py-2.5">
            <p className="text-[12.5px] text-muted-foreground">
              Colonnes attendues : Nom, Référence, Type, Adresse, Ville, Surface (m²), Pièces, Usage, Statut, Propriétaire, Loyer cible, Valeur actuelle.
            </p>
            <Button variant="outline" size="sm" onClick={downloadTemplate} className="shrink-0">
              <Download className="size-3.5" /> Télécharger le modèle
            </Button>
          </div>

          {/* 2. Fichier */}
          <label
            className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border border-dashed px-4 py-6 text-center transition-colors hover:border-primary/50 hover:bg-secondary/50"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              pickFile(e.dataTransfer.files?.[0] ?? null);
            }}
          >
            <Upload className="size-5 text-muted-foreground" />
            <span className="text-[13px] font-medium">
              {fileName || "Glisser un fichier .csv ou cliquer pour parcourir"}
            </span>
            <span className="text-[11.5px] text-muted-foreground">
              Séparateur ; ou , — encodage UTF-8 (Excel : « CSV UTF-8 »)
            </span>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
              aria-label="Sélectionner un fichier CSV"
            />
          </label>

          {/* 3. Prévisualisation */}
          {rows && (
            <div className="space-y-2">
              <div className="rounded-md border">
                <div className="max-h-72 overflow-y-auto">
                  <table className="w-full border-collapse text-[12.5px]">
                    <thead className="sticky top-0 z-10">
                      <tr className="border-b bg-secondary/70">
                        <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Ligne</th>
                        <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Nom</th>
                        <th className="hidden px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground sm:table-cell">Ville</th>
                        <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Type</th>
                        <th className="hidden px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground sm:table-cell">Statut</th>
                        <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Contrôle</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.line} className="border-b last:border-0">
                          <td className="tnum px-3 py-1.5 text-muted-foreground">{r.line}</td>
                          <td className="max-w-40 truncate px-3 py-1.5" title={r.name || undefined}>{r.name || "—"}</td>
                          <td className="hidden max-w-28 truncate px-3 py-1.5 text-muted-foreground sm:table-cell">{r.city || "—"}</td>
                          <td className="px-3 py-1.5">{r.typeLabel}</td>
                          <td className="hidden px-3 py-1.5 sm:table-cell">{r.statusLabel}</td>
                          <td className="px-3 py-1.5 text-right">
                            {r.errors.length === 0 ? (
                              <StatusBadge label="OK" tone="success" />
                            ) : (
                              <span title={r.errors.join(" · ")}>
                                <StatusBadge label={r.errors.join(" · ")} tone="danger" />
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 4. Compteur + progression */}
              <p className="text-[13px]" aria-live="polite">
                <span className="font-medium text-success">{valid.length} ligne{valid.length > 1 ? "s" : ""} valide{valid.length > 1 ? "s" : ""}</span>
                {invalid > 0 && (
                  <span className="text-destructive"> — {invalid} erreur{invalid > 1 ? "s" : ""} ignorée{invalid > 1 ? "s" : ""}</span>
                )}
              </p>
              {busy && (
                <div className="space-y-1.5" aria-live="polite">
                  <div className="flex items-center justify-between text-[12px] text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="size-3 animate-spin" /> Import en cours…
                    </span>
                    <span className="tnum">{progress.done}/{progress.total}</span>
                  </div>
                  <ProgressLux value={progress.done / progress.total} />
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>Annuler</Button>
          <Button onClick={runImport} disabled={busy || valid.length === 0}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
            {busy ? `Import ${progress.done}/${progress.total}…` : `Importer ${valid.length} bien${valid.length > 1 ? "s" : ""}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
