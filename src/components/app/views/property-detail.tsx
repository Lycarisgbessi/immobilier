"use client";

// ————— Fiche d'un bien : onglets Aperçu · Documents · Coûts · Charges · Location · Vente · Finances · Rentabilité · Historique —————
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiDelete, apiPatch } from "@/lib/client";
import { useApp } from "@/lib/store";
import { PageHeader, KpiCard, SectionCard, Money, StatusBadge, EmptyState, ProgressLux, Gauge, inputCls, useCanWrite } from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import { CostDialog, ChargeDialog, DocDialog, SaleDialog, BulkUnitsDialog } from "./property-dialogs";
import { PhotoGallery } from "./photo-gallery";
import {
  PROPERTY_STATUS, PROPERTY_STATUS_TONE, PROPERTY_PURPOSE, PROPERTY_TYPES,
  COST_CATEGORIES, CHARGE_CATEGORIES, CHARGE_FREQUENCIES, DOC_CATEGORIES,
  LEASE_STATUS, LEASE_STATUS_TONE, DUE_STATUS, DUE_STATUS_TONE, PAYMENT_METHODS, SALE_STATUS, label, badgeTone,
} from "@/lib/constants";
import { fmtMoney, fmtDate, fmtDateLong, fmtPct, fmtMoneyShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  ArrowLeft, Building2, FileText, Plus, Trash2, Wallet, Receipt, Banknote,
  Tag, Landmark, TrendingUp, History, Upload, DoorOpen, DoorClosed, Hammer, ExternalLink, Home,
} from "lucide-react";

interface Metrics {
  costsTotal: number; chargesTotal: number; charges12m: number; rentsTotal: number; rents12m: number;
  netResult12m: number; grossYield: number | null; netYield: number | null; amortMonths: number | null;
  amortProgress: number; occupancyRate: number | null; vacancyLossMonthly: number; unitCount: number;
  rentedUnits: number; dossierCompleteness: number; capitalGain: number | null; capitalGainPct: number | null;
  holdingMonths: number | null;
}
interface Unit {
  id: string; name: string; level: number | null; status: string; type: string;
  targetRent: number | null; areaSqm: number | null; metrics: Metrics;
  activeLease: { tenantName: string; rentAmount: number } | null;
}
interface Detail {
  property: {
    id: string; parentId: string | null; name: string; reference?: string | null; type: string;
    address?: string | null; city?: string | null; areaSqm?: number | null; rooms?: number | null;
    description?: string | null; photoUrl?: string | null; purpose: string; status: string;
    acquisitionMode?: string | null; targetRent?: number | null; currentValue?: number | null;
    createdAt: string;
    owner?: { id: string; name: string } | null;
    metrics: Metrics;
    activeLease?: { leaseId: string; tenantName: string; rentAmount: number; endDate: string } | null;
  };
  children: Unit[];
  docs: { id: string; name: string; category: string; docDate?: string | null; expiryDate?: string | null; hasFile?: boolean; comment?: string | null; tags?: string | null; createdAt?: string | null }[];
  costs: { id: string; category: string; label: string; amount: number; date: string; vendor?: string | null }[];
  charges: { id: string; category: string; label: string; amount: number; frequency: string; date: string; paidBy: string; status: string; supplier?: string | null }[];
  leases: { id: string; propertyName: string; tenantName: string; startDate: string; endDate: string; rentAmount: number; status: string; dueDay: number; deposit: number; lateCount?: number }[];
  dues: { id: string; dueDate: string; amount: number; paidAmount: number; status: string; leaseId: string }[];
  payments: { id: string; tenantName?: string | null; amount: number; method: string; date: string; invoiceNumber?: string | null }[];
  invoices: { id: string; number: string; date: string; total: number; status: string; type: string }[];
  sale: { id: string; buyerName: string; salePrice: number; saleDate: string; fees: number; status: string; capitalGain: number | null; capitalGainPct: number | null; listPrice?: number | null; paymentMode?: string | null } | null;
  txs: { id: string; type: string; category: string; label: string; amount: number; date: string; accountName?: string | null }[];
  metricsDetail: { gainLines: { label: string; amount: number; kind: string }[] };
}

const TABS = [
  { key: "overview", label: "Aperçu" },
  { key: "docs", label: "Documents" },
  { key: "costs", label: "Coûts" },
  { key: "charges", label: "Charges" },
  { key: "rental", label: "Location" },
  { key: "sale", label: "Vente" },
  { key: "finances", label: "Finances" },
  { key: "yield", label: "Rentabilité" },
  { key: "history", label: "Historique" },
] as const;

export function PropertyDetailPage({ id, onBack }: { id: string; onBack: () => void }) {
  const canWrite = useCanWrite();
  const qc = useQueryClient();
  const setView = useApp((s) => s.setView);
  const openCreate = useApp((s) => s.openCreate);
  const [tab, setTab] = React.useState<string>("overview");
  const [costOpen, setCostOpen] = React.useState(false);
  const [chargeOpen, setChargeOpen] = React.useState(false);
  const [docOpen, setDocOpen] = React.useState(false);
  const [saleOpen, setSaleOpen] = React.useState(false);
  const [bulkOpen, setBulkOpen] = React.useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["property", id],
    queryFn: () => apiGet<Detail>(`/api/properties/${id}`),
    enabled: !!id,
  });

  async function refresh() {
    await qc.invalidateQueries({ queryKey: ["property", id] });
    await qc.invalidateQueries({ queryKey: ["properties"] });
  }

  // Photo principale depuis la galerie : PATCH du bien puis invalidation des vues concernées
  async function setMainPhoto(dataUrl: string) {
    try {
      await apiPatch(`/api/properties/${id}`, { photoUrl: dataUrl });
      toast.success("Photo principale mise à jour");
      await qc.invalidateQueries({ queryKey: ["property", id] });
      await qc.invalidateQueries({ queryKey: ["photos", id] });
      await qc.invalidateQueries({ queryKey: ["properties"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Mise à jour impossible");
    }
  }

  if (isLoading || !data) {
    return (
      <div className="space-y-4">
        <div className="lux-skeleton h-56 rounded-[14px] bg-secondary" />
        <div className="lux-skeleton h-24 rounded-[10px] bg-secondary" />
        <div className="lux-skeleton h-64 rounded-[14px] bg-secondary" />
      </div>
    );
  }

  const p = data.property;
  const m = p.metrics;
  const isBuilding = p.type === "BUILDING" && data.children.length > 0;
  const costDialog = <CostDialog open={costOpen} onClose={() => setCostOpen(false)} propertyId={id} onSaved={refresh} />;
  const chargeDialog = <ChargeDialog open={chargeOpen} onClose={() => setChargeOpen(false)} propertyId={id} onSaved={refresh} />;
  const docDialog = <DocDialog open={docOpen} onClose={() => setDocOpen(false)} propertyId={id} onSaved={refresh} />;
  const saleDialog = <SaleDialog open={saleOpen} onClose={() => setSaleOpen(false)} property={id} propertyName={p.name} onSaved={refresh} />;

  // Mêmes règles que la vue Documents : images/PDF uniquement, blob révocable,
  // onglet « noopener » — aucun contenu exécutable ne peut s'ouvrir dans l'app.
  const SAFE_PREVIEW_MIME = /^(image\/(?:png|jpe?g|webp|gif)|application\/pdf)$/;

  async function previewDoc(docId: string) {
    try {
      const res = await apiGet<{ dataUrl: string; mimeType?: string | null; fileName?: string | null }>(
        `/api/docs/${docId}`
      );
      const [meta, b64] = res.dataUrl.split(",");
      const mime = res.mimeType || meta?.split(";")[0]?.split(":")[1] || "application/octet-stream";
      if (!SAFE_PREVIEW_MIME.test(mime)) {
        toast.info("Type de fichier non affichable dans l'application.");
        return;
      }
      const byteString = atob(b64);
      const ab = new ArrayBuffer(byteString.length);
      const ia = new Uint8Array(ab);
      for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
      const blob = new Blob([ab], { type: mime });
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      toast.info(
        e instanceof Error && e.message.includes("non autorisé")
          ? e.message
          : "Fichier non stocké en démo — métadonnées seules."
      );
    }
  }

  return (
    <div className="space-y-5">
      {/* En-tête photo */}
      <div className="overflow-hidden rounded-[14px] border bg-card">
        <div className="relative h-48 bg-secondary md:h-60">
          {p.photoUrl ? (
            <img src={p.photoUrl} alt={p.name} className="size-full object-cover" />
          ) : (
            <div className="flex size-full items-center justify-center">
              <Building2 className="size-10 text-muted-foreground/40" />
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" />
          <button
            onClick={onBack}
            className="absolute left-4 top-4 flex size-8 items-center justify-center rounded-md bg-white/85 text-[#1a1a1a] transition-opacity hover:opacity-80"
            aria-label="Retour aux biens"
          >
            <ArrowLeft className="size-4" />
          </button>
          <div className="absolute bottom-4 left-5 right-5 flex flex-wrap items-end justify-between gap-3 text-white">
            <div>
              <h1 className="font-display text-[28px] font-medium leading-tight">{p.name}</h1>
              <p className="text-[13px] text-white/80">
                {[label(PROPERTY_TYPES, p.type), p.address, p.city].filter((x) => x && x !== "—").join(" · ")}
                {p.owner ? ` — ${p.owner.name}` : ""}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <StatusBadge label={label(PROPERTY_STATUS, p.status)} tone={PROPERTY_STATUS_TONE[p.status] ?? "neutral"} />
              <span className="rounded-sm border border-white/30 bg-white/10 px-2 py-0.5 text-[11px]">
                {label(PROPERTY_PURPOSE, p.purpose)}
              </span>
            </div>
          </div>
        </div>

        {/* KPI */}
        <div className="grid grid-cols-2 gap-x-4 gap-y-3 p-4 md:grid-cols-3 xl:grid-cols-6">
          <MiniKpi label="Coût de revient" value={<Money value={m.costsTotal} short />} />
          <MiniKpi label="Charges cumulées" value={<Money value={m.chargesTotal} short />} tone="out" />
          <MiniKpi label="Loyers encaissés" value={<Money value={m.rentsTotal} short />} tone="in" />
          <MiniKpi label="Résultat net 12 mois" value={<Money value={m.netResult12m} short colored />} />
          <MiniKpi label="Rendement net" value={fmtPct(m.netYield)} />
          <MiniKpi
            label="Dossier complet"
            value={
              <span className="flex items-center gap-2">
                <ProgressLux value={m.dossierCompleteness / 100} className="w-16" tone={m.dossierCompleteness >= 70 ? "success" : "warning"} />
                {m.dossierCompleteness} %
              </span>
            }
          />
        </div>
      </div>

      {/* Onglets */}
      <div className="flex gap-1 overflow-x-auto border-b" role="tablist">
        {TABS.filter((t) => canWrite || t.key !== "finances").map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "relative whitespace-nowrap px-4 py-2.5 text-[13.5px] transition-colors",
              tab === t.key ? "font-medium text-foreground" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {t.label}
            {tab === t.key && <span className="absolute inset-x-3 -bottom-px h-[2px] rounded-full bg-primary" />}
          </button>
        ))}
      </div>

      {/* APERÇU */}
      {tab === "overview" && (
        <div className="space-y-4">
          {isBuilding && (
            <SectionCard
              title="Grille des étages et unités"
              subtitle={`${m.rentedUnits}/${m.unitCount} unités louées — ${fmtPct(m.occupancyRate, 0)} d'occupation · manque à gagner ${fmtMoneyShort(m.vacancyLossMonthly)}/mois`}
              actions={
                canWrite ? (
                  <Button variant="outline" size="sm" onClick={() => setBulkOpen(true)}>
                    <Plus className="size-3.5" /> Création en masse
                  </Button>
                ) : undefined
              }
            >
              <FloorGrid units={data.children} onOpen={(uid) => setView("properties", { propertyId: uid })} />
              <BulkUnitsDialog open={bulkOpen} onClose={() => setBulkOpen(false)} parentId={id} onSaved={refresh} />
            </SectionCard>
          )}
          {p.parentId && (
            <button onClick={onBack} className="flex items-center gap-1.5 text-[13px] text-primary hover:underline">
              <Home className="size-3.5" /> Revenir au bien parent
            </button>
          )}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <SectionCard title="Description" className="lg:col-span-2">
              <p className="text-[14px] leading-relaxed text-muted-foreground">
                {p.description || "Aucune description — ajoutez-en une pour enrichir le dossier."}
              </p>
              <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-2.5 text-[13px] md:grid-cols-3">
                <Attr label="Référence" value={p.reference || "—"} />
                <Attr label="Superficie" value={p.areaSqm ? `${p.areaSqm} m²` : "—"} />
                <Attr label="Pièces" value={p.rooms ? String(p.rooms) : "—"} />
                <Attr label="Acquisition" value={p.acquisitionMode ? label({ PURCHASE: "Achat", CONSTRUCTION: "Construction", INHERITANCE: "Héritage", GIFT: "Donation", OTHER: "Autre" }, p.acquisitionMode) : "—"} />
                <Attr label="Loyer cible" value={p.targetRent ? fmtMoney(p.targetRent) : "—"} />
                <Attr label="Valeur estimée" value={p.currentValue ? fmtMoney(p.currentValue) : "—"} />
              </dl>
            </SectionCard>
            <SectionCard title="Occupation">
              <Gauge value={m.occupancyRate ?? 0} label={p.activeLease ? `Loué — ${p.activeLease.tenantName}` : "Non loué"} sub={m.unitCount ? `${m.rentedUnits}/${m.unitCount} unités` : undefined} />
              {p.activeLease && (
                <p className="mt-4 border-t pt-3 text-[13px] text-muted-foreground">
                  Loyer {fmtMoney(p.activeLease.rentAmount)} · fin le {fmtDateLong(p.activeLease.endDate)}
                </p>
              )}
            </SectionCard>
          </div>
          <PhotoGallery
            propertyId={id}
            canWrite={canWrite}
            mainPhotoUrl={p.photoUrl ?? null}
            onSetMain={setMainPhoto}
          />
        </div>
      )}

      {/* DOCUMENTS */}
      {tab === "docs" && (
        <SectionCard
          title="Documents"
          subtitle="Dépôt optionnel — jamais bloquant"
          actions={
            canWrite ? (
              <Button size="sm" variant="outline" onClick={() => setDocOpen(true)}>
                <Upload className="size-3.5" /> Déposer
              </Button>
            ) : undefined
          }
        >
          {docDialog}
          {data.docs.length === 0 ? (
            <EmptyState icon={FileText} title="Aucun document" hint="Titre foncier, acte d'achat, plans, assurances… déposez ce que vous avez." />
          ) : (
            <DataTable
              rows={data.docs}
              getId={(d) => d.id}
              columns={[
                { key: "name", label: "Document", render: (d) => <span className="font-medium">{d.name}</span> },
                { key: "category", label: "Catégorie", render: (d) => label(DOC_CATEGORIES, d.category) },
                { key: "docDate", label: "Date", align: "right", render: (d) => fmtDate(d.docDate) },
                {
                  key: "expiryDate", label: "Expiration", align: "right", sortValue: (d) => d.expiryDate ?? "",
                  render: (d) =>
                    d.expiryDate ? (
                      <span className={cn(new Date(d.expiryDate) < new Date() && "text-destructive")}>
                        {fmtDate(d.expiryDate)}
                      </span>
                    ) : (
                      "—"
                    ),
                },
                {
                  key: "actions", label: "", align: "right", width: "90px",
                  render: (d) => (
                    <span className="flex justify-end gap-1">
                      {d.hasFile && (
                        <button onClick={() => previewDoc(d.id)} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary" title="Aperçu">
                          <ExternalLink className="size-3.5" />
                        </button>
                      )}
                      {canWrite && (
                        <button
                          onClick={async () => {
                            if (!confirm(`Supprimer « ${d.name} » ?`)) return;
                            try {
                              await apiDelete(`/api/docs/${d.id}`);
                              toast.success("Document supprimé");
                              refresh();
                            } catch (e) {
                              toast.error(e instanceof Error ? e.message : "Suppression impossible");
                            }
                          }}
                          className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          title="Supprimer"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </span>
                  ),
                },
              ]}
            />
          )}
        </SectionCard>
      )}

      {/* COÛTS */}
      {tab === "costs" && (
        <SectionCard
          title="Coûts d'acquisition et de construction"
          subtitle={`Coût de revient total : ${fmtMoney(m.costsTotal)}`}
          actions={
            canWrite ? (
              <Button size="sm" variant="outline" onClick={() => setCostOpen(true)}>
                <Plus className="size-3.5" /> Ajouter un coût
              </Button>
            ) : undefined
          }
        >
          {costDialog}
          {data.costs.length === 0 ? (
            <EmptyState icon={Wallet} title="Aucun coût enregistré" hint="Prix d'achat, frais de notaire, construction, travaux…" />
          ) : (
            <DataTable
              rows={data.costs}
              getId={(c) => c.id}
              initialSort={{ key: "date", dir: "desc" }}
              columns={[
                { key: "date", label: "Date", sortValue: (c) => c.date, render: (c) => fmtDate(c.date) },
                { key: "category", label: "Catégorie", render: (c) => label(COST_CATEGORIES, c.category) },
                { key: "label", label: "Libellé", render: (c) => <span className="font-medium">{c.label}</span> },
                { key: "vendor", label: "Vendeur / fournisseur", hideBelow: "md", render: (c) => c.vendor ?? "—" },
                { key: "amount", label: "Montant", align: "right", sortValue: (c) => c.amount, render: (c) => <Money value={c.amount} className="font-medium" /> },
                {
                  key: "actions", label: "", align: "right", width: "60px",
                  render: (c) =>
                    canWrite ? (
                      <button
                        onClick={async () => {
                          if (!confirm(`Supprimer « ${c.label} » ?`)) return;
                          try {
                            await apiDelete(`/api/costs/${c.id}`);
                            toast.success("Coût supprimé");
                            refresh();
                          } catch (e) {
                            toast.error(e instanceof Error ? e.message : "Suppression impossible");
                          }
                        }}
                        className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    ) : null,
                },
              ]}
            />
          )}
        </SectionCard>
      )}

      {/* CHARGES */}
      {tab === "charges" && (
        <SectionCard
          title="Charges d'exploitation"
          subtitle={`Cumul : ${fmtMoney(m.chargesTotal)} · 12 derniers mois : ${fmtMoney(m.charges12m)}`}
          actions={
            canWrite ? (
              <Button size="sm" variant="outline" onClick={() => setChargeOpen(true)}>
                <Plus className="size-3.5" /> Ajouter une charge
              </Button>
            ) : undefined
          }
        >
          {chargeDialog}
          {data.charges.length === 0 ? (
            <EmptyState icon={Receipt} title="Aucune charge" hint="Gardiennage, électricité, entretien, taxes…" />
          ) : (
            <DataTable
              rows={data.charges}
              getId={(c) => c.id}
              initialSort={{ key: "date", dir: "desc" }}
              columns={[
                { key: "date", label: "Date", sortValue: (c) => c.date, render: (c) => fmtDate(c.date) },
                { key: "category", label: "Catégorie", render: (c) => label(CHARGE_CATEGORIES, c.category) },
                { key: "label", label: "Libellé", render: (c) => <span className="font-medium">{c.label}</span> },
                { key: "frequency", label: "Nature", hideBelow: "md", render: (c) => label(CHARGE_FREQUENCIES, c.frequency) },
                { key: "paidBy", label: "À la charge de", hideBelow: "md", render: (c) => (c.paidBy === "OWNER" ? "Propriétaire" : "Locataire") },
                {
                  key: "status", label: "Statut", align: "center",
                  render: (c) => (
                    <StatusBadge label={c.status === "PAID" ? "Payée" : "À payer"} tone={c.status === "PAID" ? "success" : "warning"} />
                  ),
                },
                { key: "amount", label: "Montant", align: "right", sortValue: (c) => c.amount, render: (c) => <Money value={c.amount} /> },
                {
                  key: "actions", label: "", align: "right", width: "60px",
                  render: (c) =>
                    canWrite ? (
                      <button
                        onClick={async () => {
                          if (!confirm(`Supprimer « ${c.label} » ?`)) return;
                          try {
                            await apiDelete(`/api/charges/${c.id}`);
                            toast.success("Charge supprimée");
                            refresh();
                          } catch (e) {
                            toast.error(e instanceof Error ? e.message : "Suppression impossible");
                          }
                        }}
                        className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    ) : null,
                },
              ]}
            />
          )}
        </SectionCard>
      )}

      {/* LOCATION */}
      {tab === "rental" && (
        <div className="space-y-4">
          <SectionCard
            title="Baux"
            actions={
              canWrite ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setView("leases");
                    openCreate("lease");
                  }}
                >
                  <Plus className="size-3.5" /> Créer un bail
                </Button>
              ) : undefined
            }
          >
            {data.leases.length === 0 ? (
              <EmptyState icon={FileText} title="Aucun bail" hint="Créez un bail pour générer l'échéancier des loyers." />
            ) : (
              <ul className="divide-y">
                {data.leases.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <p className="text-[14px] font-medium">{l.tenantName}</p>
                      <p className="text-[12.5px] text-muted-foreground">
                        Du {fmtDate(l.startDate)} au {fmtDate(l.endDate)} · échéance le {l.dueDay}
                        {l.lateCount ? ` · ${l.lateCount} échéance(s) en retard` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <Money value={l.rentAmount} className="font-medium" />
                      <StatusBadge label={label(LEASE_STATUS, l.status)} tone={LEASE_STATUS_TONE[l.status] ?? "neutral"} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
          <SectionCard title="Échéances de loyer" subtitle="Historique complet">
            <DataTable
              rows={data.dues}
              getId={(d) => d.id}
              initialSort={{ key: "dueDate", dir: "desc" }}
              pageSize={10}
              columns={[
                { key: "dueDate", label: "Échéance", sortValue: (d) => d.dueDate, render: (d) => fmtDate(d.dueDate) },
                { key: "amount", label: "Montant", align: "right", render: (d) => <Money value={d.amount} /> },
                { key: "paidAmount", label: "Encaissé", align: "right", render: (d) => <Money value={d.paidAmount} /> },
                {
                  key: "status", label: "Statut", align: "center",
                  render: (d) => <StatusBadge label={label(DUE_STATUS, d.status)} tone={DUE_STATUS_TONE[d.status] ?? "neutral"} />,
                },
              ]}
            />
          </SectionCard>
        </div>
      )}

      {/* VENTE */}
      {tab === "sale" && (
        <SectionCard
          title="Vente"
          subtitle={
            data.sale
              ? data.sale.status === "SOLD"
                ? "Vente réalisée — plus-value détaillée"
                : "Bien en vente"
              : "Mise en vente ou vente réalisée"
          }
          actions={
            canWrite ? (
              <Button size="sm" variant="outline" onClick={() => setSaleOpen(true)}>
                {data.sale ? "Modifier" : "Enregistrer"}
              </Button>
            ) : undefined
          }
        >
          {saleDialog}
          {!data.sale ? (
            <EmptyState
              icon={Tag}
              title="Aucune vente enregistrée"
              hint="Enregistrez la mise en vente puis la vente : la plus-value intègre toutes les charges payées pendant la détention."
            />
          ) : (
            <SalePanel
              sale={data.sale}
              gainLines={data.metricsDetail.gainLines}
              rentsTotal={m.rentsTotal}
              holdingMonths={m.holdingMonths}
            />
          )}
        </SectionCard>
      )}

      {/* FINANCES */}
      {tab === "finances" && (
        <SectionCard
          title="Finances du bien"
          subtitle={`Entrées ${fmtMoney(m.rentsTotal)} — sorties ${fmtMoney(m.chargesTotal + m.costsTotal)}`}
        >
          {data.txs.length === 0 ? (
            <EmptyState icon={Landmark} title="Aucun mouvement" hint="Les coûts, charges et loyers apparaissent ici." />
          ) : (
            <DataTable
              rows={data.txs}
              getId={(t) => t.id}
              initialSort={{ key: "date", dir: "desc" }}
              pageSize={14}
              columns={[
                { key: "date", label: "Date", sortValue: (t) => t.date, render: (t) => fmtDate(t.date) },
                { key: "type", label: "Type", render: (t) => <StatusBadge label={t.type === "IN" ? "Entrée" : "Sortie"} tone={t.type === "IN" ? "success" : "danger"} /> },
                { key: "category", label: "Catégorie", render: (t) => label({ ...COST_CATEGORIES, ...CHARGE_CATEGORIES, LOYER: "Loyer", VENTE: "Vente" }, t.category) },
                { key: "label", label: "Libellé", render: (t) => <span className="font-medium">{t.label}</span> },
                { key: "accountName", label: "Compte", hideBelow: "md", render: (t) => t.accountName ?? "—" },
                {
                  key: "amount", label: "Montant", align: "right", sortValue: (t) => t.amount,
                  render: (t) => <Money value={t.type === "IN" ? t.amount : -t.amount} colored />,
                },
              ]}
            />
          )}
        </SectionCard>
      )}

      {/* RENTABILITÉ */}
      {tab === "yield" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <SectionCard title="Rendement" subtitle="Base : 12 derniers mois">
            <div className="grid grid-cols-2 gap-4">
              <KpiCard label="Rendement brut" value={fmtPct(m.grossYield)} hint="Loyers / coût de revient" />
              <KpiCard label="Rendement net" value={fmtPct(m.netYield)} hint="(Loyers − charges) / coût de revient" tone="accent" />
            </div>
            <div className="mt-4 space-y-2 border-t pt-4 text-[13px]">
              <Row label="Loyers encaissés (12 mois)" value={<Money value={m.rents12m} colored />} />
              <Row label="Charges (12 mois)" value={<Money value={m.charges12m} />} />
              <Row label="Résultat net (12 mois)" value={<Money value={m.netResult12m} colored />} />
              {m.occupancyRate != null && (
                <Row label="Manque à gagner de la vacance" value={<span className="tnum">{fmtMoney(m.vacancyLossMonthly)} / mois</span>} />
              )}
            </div>
          </SectionCard>
          <SectionCard title="Amortissement" subtitle="Retour sur investissement">
            {m.amortMonths != null ? (
              <>
                <div className="flex items-end justify-between">
                  <p className="font-display text-[44px] leading-none font-medium tnum">
                    {m.amortMonths < 24 ? `${Math.round(m.amortMonths)} mois` : `${(m.amortMonths / 12).toFixed(1).replace(".", ",")} ans`}
                  </p>
                  <p className="text-[13px] text-muted-foreground">au rythme actuel</p>
                </div>
                <div className="mt-4 space-y-1.5">
                  <div className="flex justify-between text-[12.5px] text-muted-foreground">
                    <span>Amortissement du coût de revient</span>
                    <span className="tnum">{fmtPct(m.amortProgress, 1)}</span>
                  </div>
                  <ProgressLux value={m.amortProgress} tone="success" />
                  <p className="mt-2 text-[12.5px] text-muted-foreground">
                    {fmtMoney(m.rentsTotal)} encaissés sur {fmtMoney(m.costsTotal)} investis.
                  </p>
                </div>
              </>
            ) : (
              <EmptyState
                icon={TrendingUp}
                title="Amortissement non calculable"
                hint="Renseignez le coût de revient et générez des loyers pour estimer le délai de retour sur investissement."
              />
            )}
          </SectionCard>
        </div>
      )}

      {/* HISTORIQUE */}
      {tab === "history" && <HistoryPanel data={data} />}

      {/* Actions rapides flottantes */}
      {canWrite && (
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setCostOpen(true)}><Wallet className="size-3.5" /> Coût</Button>
        <Button variant="outline" size="sm" onClick={() => setChargeOpen(true)}><Receipt className="size-3.5" /> Charge</Button>
        <Button variant="outline" size="sm" onClick={() => setDocOpen(true)}><Upload className="size-3.5" /> Document</Button>
        {p.status !== "SOLD" && (
          <Button variant="outline" size="sm" onClick={() => setSaleOpen(true)}><Tag className="size-3.5" /> Vente</Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={async () => {
            if (!confirm(`Supprimer définitivement « ${p.name} » et toutes ses données ?`)) return;
            try {
              await apiDelete(`/api/properties/${id}`);
              toast.success("Bien supprimé");
              onBack();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Erreur");
            }
          }}
        >
          <Trash2 className="size-3.5" /> Supprimer le bien
        </Button>
      </div>
      )}
    </div>
  );
}

function MiniKpi({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "in" | "out" }) {
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-[0.07em] text-muted-foreground">{label}</p>
      <p className={cn("mt-0.5 text-[15px] font-medium tnum", tone === "in" && "money-in", tone === "out" && "money-out")}>{value}</p>
    </div>
  );
}

function Attr({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11.5px] uppercase tracking-[0.06em] text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-medium">{value}</dd>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

function FloorGrid({ units, onOpen }: { units: Unit[]; onOpen: (id: string) => void }) {
  const levels = new Map<number | null, Unit[]>();
  for (const u of units) {
    const arr = levels.get(u.level) ?? [];
    arr.push(u);
    levels.set(u.level, arr);
  }
  const sorted = [...levels.entries()].sort((a, b) => (b[0] ?? 0) - (a[0] ?? 0));
  return (
    <div className="space-y-3">
      {sorted.map(([level, us]) => (
        <div key={level ?? 0}>
          <p className="mb-1.5 text-[11.5px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
            {level != null ? `${level}${level === 1 ? "ᵉʳ" : "ᵉ"} niveau` : "Unités"}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {us.map((u) => {
              const rented = !!u.activeLease;
              const works = u.status === "WORKS";
              return (
                <button
                  key={u.id}
                  onClick={() => onOpen(u.id)}
                  className={cn(
                    "group rounded-[10px] border p-3 text-left transition-all hover:shadow-[0_2px_10px_rgba(20,15,5,0.06)]",
                    rented ? "border-success/30 bg-success/5" : works ? "border-warning/30 bg-warning/5" : "border-border bg-background"
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[13.5px] font-medium">{u.name}</span>
                    {rented ? (
                      <DoorClosed className="size-4 text-success" />
                    ) : (
                      <DoorOpen className="size-4 text-muted-foreground/60" />
                    )}
                  </div>
                  <p className="mt-1 text-[11.5px] text-muted-foreground">
                    {rented ? u.activeLease!.tenantName : u.status === "WORKS" ? "En travaux" : "Libre"}
                  </p>
                  <p className="mt-0.5 text-[11.5px] tnum text-muted-foreground">
                    {u.activeLease ? fmtMoneyShort(u.activeLease.rentAmount) : u.targetRent ? `cible ${fmtMoneyShort(u.targetRent)}` : "—"}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function SalePanel({
  sale, gainLines, rentsTotal, holdingMonths,
}: {
  sale: NonNullable<Detail["sale"]>;
  gainLines: { label: string; amount: number; kind: string }[];
  rentsTotal: number;
  holdingMonths: number | null;
}) {
  const catLabel = (k: string) => label({ ...COST_CATEGORIES }, k);
  const costOfOwnership = gainLines.filter((l) => l.kind === "out").reduce((s, l) => s + l.amount, 0);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard
          label={sale.status === "SOLD" ? "Plus-value réalisée" : "Coût total de détention"}
          value={
            sale.status === "SOLD" ? (
              <Money value={sale.capitalGain} short colored />
            ) : (
              <Money value={costOfOwnership} short />
            )
          }
          hint={
            sale.status === "SOLD"
              ? `${fmtPct(sale.capitalGainPct)} du coût de détention · détention ${holdingMonths ? Math.round(holdingMonths) + " mois" : "—"}`
              : "Achat + frais + travaux + charges cumulées"
          }
          tone={sale.status === "SOLD" ? (sale.capitalGain ?? 0) >= 0 ? "in" : "out" : undefined}
        />
        <KpiCard label="Prix de vente" value={<Money value={sale.salePrice} short />} hint={sale.buyerName} />
        <KpiCard label="Loyers encaissés (à part)" value={<Money value={rentsTotal} short colored />} hint="Présentés séparément de la plus-value" />
      </div>

      <div className="overflow-hidden rounded-[10px] border">
        <table className="w-full text-[13px]">
          <tbody className="divide-y">
            {gainLines.map((l, i) => (
              <tr key={i}>
                <td className="px-4 py-2.5">
                  {l.kind === "out" && l.label === "Charges d'exploitation cumulées"
                    ? l.label
                    : catLabel(l.label)}
                </td>
                <td className={cn("px-4 py-2.5 text-right tnum", l.kind === "out" ? "text-destructive" : "money-in")}>
                  {l.kind === "out" ? "−" : "+"}{" "}
                  <Money value={l.amount} />
                </td>
              </tr>
            ))}
            <tr className="bg-secondary/60 font-medium">
              <td className="px-4 py-3">
                {sale.status === "SOLD" ? "Plus-value" : "Coût total de détention"}
              </td>
              <td className="px-4 py-3 text-right tnum">
                {sale.status === "SOLD" ? <Money value={sale.capitalGain} colored /> : <Money value={costOfOwnership} />}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-[12.5px] text-muted-foreground">
        Détente de {holdingMonths ? Math.round(holdingMonths) : "—"} mois · vente du {fmtDateLong(sale.saleDate)} ·
        mode {sale.paymentMode === "CASH" ? "comptant" : "échelonné"}.
      </p>
    </div>
  );
}

function HistoryPanel({ data }: { data: Detail }) {
  type Ev = { date: Date; label: string; detail: string; kind: string; amount?: number };
  const events: Ev[] = [
    ...data.costs.map((c) => ({ date: new Date(c.date), label: "Coût", detail: c.label, kind: "cost", amount: c.amount })),
    ...data.charges.map((c) => ({ date: new Date(c.date), label: "Charge", detail: c.label, kind: "charge", amount: c.amount })),
    ...data.leases.map((l) => ({ date: new Date(l.startDate), label: "Bail", detail: `${l.tenantName} — ${fmtMoney(l.rentAmount)}/mois`, kind: "lease" })),
    ...data.payments.map((p) => ({ date: new Date(p.date), label: "Encaissement", detail: `${p.tenantName ?? ""} · ${PAYMENT_METHODS[p.method] ?? p.method}`, kind: "payment", amount: p.amount })),
    ...data.docs.map((d) => ({ date: new Date(d.createdAt ?? ""), label: "Document", detail: d.name, kind: "doc" })),
  ];
  if (data.sale) {
    events.push({ date: new Date(data.sale.saleDate), label: "Vente", detail: `${data.sale.buyerName} — ${fmtMoney(data.sale.salePrice)}`, kind: "sale", amount: data.sale.salePrice });
  }
  events.sort((a, b) => b.date.getTime() - a.date.getTime());
  const icons: Record<string, React.ComponentType<{ className?: string }>> = {
    cost: Wallet, charge: Receipt, lease: FileText, payment: Banknote, doc: Upload, sale: Tag,
  };
  const KIND_TONE: Record<string, string> = {
    cost: "bg-secondary text-muted-foreground",
    charge: "bg-secondary text-muted-foreground",
    lease: "bg-primary/10 text-primary",
    payment: "bg-success/10 text-success",
    doc: "bg-secondary text-muted-foreground",
    sale: "bg-primary/10 text-primary",
  };
  if (events.length === 0) {
    return <EmptyState icon={History} title="Aucun historique" hint="Les opérations du bien apparaîtront ici." />;
  }
  return (
    <SectionCard title="Historique" subtitle="Chronologie de toutes les opérations">
      <ol className="relative ml-3 space-y-4 border-l pl-5">
        {events.slice(0, 60).map((e, i) => {
          const Icon = icons[e.kind] ?? History;
          return (
            <li key={i} className="relative">
              <span className={cn("absolute -left-[30px] flex size-6 items-center justify-center rounded-full border", KIND_TONE[e.kind])}>
                <Icon className="size-3" />
              </span>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[13.5px]">
                  <span className="font-medium">{e.label}</span> — {e.detail}
                </p>
                <span className="text-[12px] text-muted-foreground">
                  {e.amount != null ? <Money value={e.amount} short /> : ""} {fmtDate(e.date)}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </SectionCard>
  );
}
