"use client";

// ————— Charges et dépenses : registre, charges récurrentes, répartition —————
import * as React from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiPatch, apiDelete } from "@/lib/client";
import { useApp } from "@/lib/store";
import type { ChargeItem, PropertyItem } from "@/lib/types";
import {
  KpiCard, PageHeader, SectionCard, Money, StatusBadge, Field, inputCls, ProgressLux, SkeletonRows, useCanWrite,
} from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import { CategoryPie } from "@/components/app/ui/charts";
import { CHARGE_CATEGORIES, CHARGE_FREQUENCIES, CHARGE_STATUS_TONE, label } from "@/lib/constants";
import { fmtDate, fmtMoneyShort, toInputDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Check, Plus, Receipt, Trash2 } from "lucide-react";

async function invalidateAll(qc: QueryClient) {
  await Promise.all(
    [["charges"], ["tx"], ["dashboard"], ["properties"], ["alerts"]].map((key) =>
      qc.invalidateQueries({ queryKey: key })
    )
  );
}

/** Options groupées d'un select de biens : racines puis leurs unités indentées */
function PropertyOptions({ properties }: { properties: PropertyItem[] }) {
  const roots = properties.filter((p) => !p.parentId);
  return (
    <>
      {roots.map((r) => (
        <optgroup key={r.id} label={r.name}>
          <option value={r.id}>{r.name}</option>
          {properties
            .filter((u) => u.parentId === r.id)
            .map((u) => (
              <option key={u.id} value={u.id}>— {u.name}</option>
            ))}
        </optgroup>
      ))}
    </>
  );
}

export function ChargesView() {
  const canWrite = useCanWrite();
  const qc = useQueryClient();
  const createKind = useApp((s) => s.createKind);
  const openCreate = useApp((s) => s.openCreate);
  const [createOpen, setCreateOpen] = React.useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["charges"],
    queryFn: () => apiGet<{ charges: ChargeItem[] }>("/api/charges"),
  });
  const { data: propsData } = useQuery({
    queryKey: ["properties"],
    queryFn: () => apiGet<{ properties: PropertyItem[] }>("/api/properties"),
  });

  // Intention globale « Nouvelle charge » (bouton Nouveau du shell)
  React.useEffect(() => {
    if (createKind === "charge") {
      setCreateOpen(true);
      openCreate(null);
    }
  }, [createKind, openCreate]);

  const charges = data?.charges ?? [];
  const properties = propsData?.properties ?? [];

  // Filtres
  const [catFilter, setCatFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [freqFilter, setFreqFilter] = React.useState("");
  const [propFilter, setPropFilter] = React.useState("");

  const filtered = React.useMemo(
    () =>
      charges.filter(
        (c) =>
          (!catFilter || c.category === catFilter) &&
          (!statusFilter || c.status === statusFilter) &&
          (!freqFilter || c.frequency === freqFilter) &&
          (!propFilter || c.propertyId === propFilter)
      ),
    [charges, catFilter, statusFilter, freqFilter, propFilter]
  );

  // KPI
  const kpis = React.useMemo(() => {
    const now = new Date();
    const oneYearAgo = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
    let last12 = 0;
    let month = 0;
    let monthPaid = 0;
    let toPay = 0;
    let toPayCount = 0;
    let budget = 0;
    for (const c of charges) {
      const d = new Date(c.date);
      const inMonth =
        !isNaN(d.getTime()) && d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
      if (!isNaN(d.getTime()) && d >= oneYearAgo) last12 += c.amount;
      if (inMonth) {
        month += c.amount;
        if (c.status === "PAID") monthPaid += c.amount;
      }
      if (c.status === "TO_PAY") {
        toPay += c.amount;
        toPayCount += 1;
      }
      if (c.frequency === "MONTHLY" && c.budget != null) budget += c.budget;
    }
    return { last12, month, monthPaid, toPay, toPayCount, budget };
  }, [charges]);

  // Budget vs réalisé : ton selon la part du budget mensuel consommée
  const budgetRatio = kpis.budget > 0 ? kpis.monthPaid / kpis.budget : 0;
  const budgetTone: "success" | "warning" | "danger" =
    budgetRatio < 0.8 ? "success" : budgetRatio < 1 ? "warning" : "danger";

  // Répartition par catégorie (top 6, montants filtrés)
  const byCat = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const c of filtered) m.set(c.category, (m.get(c.category) ?? 0) + c.amount);
    return [...m.entries()]
      .map(([category, amount]) => ({ label: label(CHARGE_CATEGORIES, category), amount }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 6);
  }, [filtered]);

  async function markPaid(c: ChargeItem) {
    try {
      await apiPatch(`/api/charges/${c.id}`, { status: "PAID" });
      toast.success("Charge marquée payée");
      await invalidateAll(qc);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    }
  }

  async function removeCharge(c: ChargeItem) {
    if (!confirm(`Supprimer « ${c.label} » ?`)) return;
    try {
      await apiDelete(`/api/charges/${c.id}`);
      toast.success("Charge supprimée");
      await invalidateAll(qc);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    }
  }

  const columns: Column<ChargeItem>[] = [
    {
      key: "date",
      label: "Date",
      sortValue: (c) => c.date,
      render: (c) => <span className="tnum whitespace-nowrap">{fmtDate(c.date)}</span>,
    },
    {
      key: "category",
      label: "Catégorie",
      sortValue: (c) => label(CHARGE_CATEGORIES, c.category),
      hideBelow: "sm",
      render: (c) => <span className="text-muted-foreground">{label(CHARGE_CATEGORIES, c.category)}</span>,
    },
    {
      key: "label",
      label: "Libellé",
      sortValue: (c) => c.label,
      render: (c) => <span className="font-medium">{c.label}</span>,
    },
    {
      key: "property",
      label: "Bien",
      sortValue: (c) => c.propertyName ?? "",
      hideBelow: "md",
      render: (c) => <span className="text-muted-foreground">{c.propertyName ?? "—"}</span>,
    },
    {
      key: "frequency",
      label: "Nature",
      sortValue: (c) => c.frequency,
      hideBelow: "md",
      render: (c) => (
        <span className="text-[12.5px] text-muted-foreground">{label(CHARGE_FREQUENCIES, c.frequency)}</span>
      ),
    },
    {
      key: "paidBy",
      label: "À la charge de",
      sortValue: (c) => c.paidBy,
      hideBelow: "md",
      render: (c) => (
        <span className="flex flex-col gap-0.5 leading-tight">
          <span>{c.paidBy === "TENANT" ? "Locataire" : "Propriétaire"}</span>
          {c.rebillable && <span className="text-[11px] text-primary">Refacturable</span>}
        </span>
      ),
    },
    {
      key: "status",
      label: "Statut",
      align: "center",
      sortValue: (c) => c.status,
      render: (c) => (
        <span className="inline-flex items-center gap-2">
          <StatusBadge
            label={c.status === "PAID" ? "Payée" : "À payer"}
            tone={CHARGE_STATUS_TONE[c.status] ?? "neutral"}
          />
          {canWrite && c.status === "TO_PAY" && (
            <Button
              variant="outline"
              size="sm"
              className="h-6 gap-1 rounded-sm px-2 text-[11px]"
              onClick={() => markPaid(c)}
              title="Marquer cette charge comme payée"
            >
              <Check className="size-3" /> Marquer payée
            </Button>
          )}
        </span>
      ),
    },
    {
      key: "supplier",
      label: "Fournisseur",
      sortValue: (c) => c.supplier ?? "",
      hideBelow: "md",
      render: (c) => <span className="text-muted-foreground">{c.supplier ?? "—"}</span>,
    },
    {
      key: "amount",
      label: "Montant",
      align: "right",
      sortValue: (c) => c.amount,
      render: (c) => <Money value={c.amount} className="font-medium" />,
    },
    {
      key: "actions",
      label: "",
      align: "right",
      width: "56px",
      render: (c) =>
        canWrite ? (
          <button
            onClick={() => removeCharge(c)}
            title="Supprimer"
            aria-label={`Supprimer la charge ${c.label}`}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
          </button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Charges et dépenses"
        subtitle="Charges récurrentes et ponctuelles du portefeuille — suivi budgétaire et refacturation"
        actions={
          canWrite ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" /> Nouvelle charge
            </Button>
          ) : undefined
        }
      />

      {/* KPI */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Charges 12 derniers mois"
          value={<Money value={kpis.last12} short />}
          hint="Occurrences échues sur un an"
          loading={isLoading}
        />
        <KpiCard
          label="Charges du mois"
          value={<Money value={kpis.month} short />}
          tone="out"
          hint="Mois en cours"
          loading={isLoading}
        />
        <KpiCard
          label="En attente de paiement"
          value={<Money value={kpis.toPay} short />}
          tone="accent"
          hint={`${kpis.toPayCount} charge${kpis.toPayCount > 1 ? "s" : ""} à régler`}
          loading={isLoading}
        />
        <KpiCard
          label="Budget vs réalisé"
          value={
            kpis.budget > 0 ? (
              <Money value={kpis.budget} short />
            ) : (
              <Money value={kpis.monthPaid} short />
            )
          }
          hint={
            kpis.budget > 0
              ? `Réalisé ce mois : ${fmtMoneyShort(kpis.monthPaid)} — ${Math.round(budgetRatio * 100)} % du budget`
              : "Charges payées du mois — aucun budget mensuel défini"
          }
          loading={isLoading}
        >
          {kpis.budget > 0 && (
            <ProgressLux value={budgetRatio} tone={budgetTone} className="mt-3" />
          )}
        </KpiCard>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {/* Registre */}
        <SectionCard
          title="Registre des charges"
          subtitle={`${filtered.length} charge${filtered.length > 1 ? "s" : ""} affichée${filtered.length > 1 ? "s" : ""}`}
          className="xl:col-span-2"
          bodyClassName="p-4"
        >
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className={`h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-48 text-[12.5px]`}
              aria-label="Filtrer par catégorie"
            >
              <option value="">Toutes les catégories</option>
              {Object.entries(CHARGE_CATEGORIES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className={`h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-32 text-[12.5px]`}
              aria-label="Filtrer par statut"
            >
              <option value="">Tous statuts</option>
              <option value="PAID">Payées</option>
              <option value="TO_PAY">À payer</option>
            </select>
            <select
              value={freqFilter}
              onChange={(e) => setFreqFilter(e.target.value)}
              className={`h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-36 text-[12.5px]`}
              aria-label="Filtrer par nature"
            >
              <option value="">Toutes natures</option>
              {Object.entries(CHARGE_FREQUENCIES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
            <select
              value={propFilter}
              onChange={(e) => setPropFilter(e.target.value)}
              className={`h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-48 text-[12.5px]`}
              aria-label="Filtrer par bien"
            >
              <option value="">Tous les biens</option>
              <PropertyOptions properties={properties} />
            </select>
          </div>

          <DataTable
            rows={filtered}
            getId={(c) => c.id}
            loading={isLoading}
            searchable
            searchPlaceholder="Rechercher une charge…"
            emptyIcon={Receipt}
            emptyTitle="Aucune charge"
            emptyHint="Enregistrez une charge récurrente ou ponctuelle pour suivre vos dépenses."
            emptyAction={
              canWrite ? (
                <Button onClick={() => setCreateOpen(true)}>
                  <Plus className="size-4" /> Nouvelle charge
                </Button>
              ) : undefined
            }
            columns={columns}
            initialSort={{ key: "date", dir: "desc" }}
            pageSize={12}
          />
        </SectionCard>

        {/* Répartition */}
        <SectionCard title="Répartition par catégorie" subtitle="Top 6 — montants affichés" bodyClassName="p-4">
          {isLoading ? (
            <SkeletonRows rows={5} />
          ) : (
            <>
              <CategoryPie data={byCat} />
              <ul className="mt-3 space-y-1.5 border-t pt-3">
                {byCat.slice(0, 4).map((c) => (
                  <li key={c.label} className="flex items-center justify-between text-[12.5px]">
                    <span className="text-muted-foreground">{c.label}</span>
                    <Money value={c.amount} short />
                  </li>
                ))}
              </ul>
            </>
          )}
        </SectionCard>
      </div>

      <ChargeCreateDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        properties={properties}
        loadingProperties={!propsData}
      />
    </div>
  );
}

/* ————— Dialog de création d'une charge ————— */
function ChargeCreateDialog({
  open,
  onClose,
  properties,
  loadingProperties,
}: {
  open: boolean;
  onClose: () => void;
  properties: PropertyItem[];
  loadingProperties: boolean;
}) {
  const qc = useQueryClient();
  const [form, setForm] = React.useState({
    propertyId: "",
    category: "MAINTENANCE",
    label: "",
    amount: "",
    budget: "",
    frequency: "ONE_TIME",
    date: toInputDate(new Date()),
    paidBy: "OWNER",
    rebillable: false,
    status: "PAID",
    supplier: "",
    notes: "",
  });
  const [busy, setBusy] = React.useState(false);
  const set = (k: string, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));

  // Réinitialisation à chaque ouverture : aucun brouillon résiduel d'une
  // création annulée (le garde propertyId pré-sélection reste actif)
  React.useEffect(() => {
    if (open) {
      setForm({
        propertyId: "",
        category: "MAINTENANCE",
        label: "",
        amount: "",
        budget: "",
        frequency: "ONE_TIME",
        date: toInputDate(new Date()),
        paidBy: "OWNER",
        rebillable: false,
        status: "PAID",
        supplier: "",
        notes: "",
      });
    }
  }, [open]);

  // Pré-sélectionne le premier bien racine une fois la liste chargée
  React.useEffect(() => {
    if (!form.propertyId && properties.length > 0) {
      const root = properties.find((p) => !p.parentId) ?? properties[0];
      setForm((f) => (f.propertyId ? f : { ...f, propertyId: root.id }));
    }
  }, [properties, form.propertyId]);

  async function save() {
    if (!form.propertyId) {
      toast.error("Sélectionnez le bien ou l'unité concerné.");
      return;
    }
    if (!form.label.trim() || !form.amount) {
      toast.error("Libellé et montant sont requis.");
      return;
    }
    setBusy(true);
    try {
      const res = await apiPost<{ id: string; occurrences: number }>("/api/charges", {
        propertyId: form.propertyId,
        category: form.category,
        label: form.label.trim(),
        amount: Number(form.amount),
        budget: form.budget.trim() ? Number(form.budget.replace(/\s/g, "")) : undefined,
        frequency: form.frequency,
        date: form.date,
        paidBy: form.paidBy,
        rebillable: form.rebillable,
        status: form.status,
        supplier: form.supplier || undefined,
        notes: form.notes || undefined,
      });
      toast.success(
        res.occurrences > 1
          ? `Charge enregistrée — ${res.occurrences} occurrences générées`
          : "Charge enregistrée"
      );
      await invalidateAll(qc);
      onClose();
      setForm((f) => ({
        ...f,
        category: "MAINTENANCE",
        label: "",
        amount: "",
        budget: "",
        frequency: "ONE_TIME",
        date: toInputDate(new Date()),
        paidBy: "OWNER",
        rebillable: false,
        status: "PAID",
        supplier: "",
        notes: "",
      }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Nouvelle charge</DialogTitle>
          <DialogDescription>
            Récurrente : les occurrences passées et les 3 prochains mois seront générées automatiquement.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Bien ou unité" required className="col-span-2">
            <select
              value={form.propertyId}
              onChange={(e) => set("propertyId", e.target.value)}
              className={inputCls}
              disabled={loadingProperties}
            >
              {loadingProperties ? (
                <option value="">Chargement des biens…</option>
              ) : (
                <PropertyOptions properties={properties} />
              )}
            </select>
          </Field>
          <Field label="Catégorie" required>
            <select value={form.category} onChange={(e) => set("category", e.target.value)} className={inputCls}>
              {Object.entries(CHARGE_CATEGORIES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <Field
            label="Nature"
            hint={
              form.frequency !== "ONE_TIME"
                ? "Les occurrences passées et les 3 prochains mois seront générées."
                : undefined
            }
          >
            <select value={form.frequency} onChange={(e) => set("frequency", e.target.value)} className={inputCls}>
              {Object.entries(CHARGE_FREQUENCIES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="Libellé" required className="col-span-2">
            <input
              value={form.label}
              onChange={(e) => set("label", e.target.value)}
              className={inputCls}
              placeholder="Ex. Gardiennage 24 h"
            />
          </Field>
          <Field label="Montant (GNF)" required>
            <input
              type="number"
              min="0"
              value={form.amount}
              onChange={(e) => set("amount", e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field
            label="Budget mensuel (GNF)"
            optional
            hint={form.frequency !== "MONTHLY" ? "Pertinent surtout pour les charges mensuelles" : "Comparé au réalisé dans le tableau de bord"}
          >
            <input
              type="number"
              min="0"
              value={form.budget}
              onChange={(e) => set("budget", e.target.value)}
              className={inputCls}
              placeholder="Ex. 250000"
            />
          </Field>
          <Field label="Date">
            <input type="date" value={form.date} onChange={(e) => set("date", e.target.value)} className={inputCls} />
          </Field>
          <Field label="À la charge de">
            <select value={form.paidBy} onChange={(e) => set("paidBy", e.target.value)} className={inputCls}>
              <option value="OWNER">Propriétaire</option>
              <option value="TENANT">Locataire</option>
            </select>
          </Field>
          <Field label="Statut">
            <select value={form.status} onChange={(e) => set("status", e.target.value)} className={inputCls}>
              <option value="PAID">Payée</option>
              <option value="TO_PAY">À payer</option>
            </select>
          </Field>
          <Field label="Fournisseur" optional>
            <input value={form.supplier} onChange={(e) => set("supplier", e.target.value)} className={inputCls} />
          </Field>
          <label className="col-span-2 flex items-center gap-2 self-end pb-2.5 text-[13px]">
            <input
              type="checkbox"
              checked={form.rebillable}
              onChange={(e) => set("rebillable", e.target.checked)}
              className="accent-[var(--primary)]"
            />
            Refacturable au locataire
          </label>
          <Field label="Notes" optional className="col-span-2">
            <textarea
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              className={`${inputCls} h-16 py-2`}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={busy}>Enregistrer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
