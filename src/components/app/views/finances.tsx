"use client";

// ————— Finances : comptes de trésorerie, mouvements (entrées / sorties), export CSV —————
import * as React from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiDelete } from "@/lib/client";
import { useApp } from "@/lib/store";
import type { TxItem, AccountItem, PropertyItem } from "@/lib/types";
import {
  KpiCard, PageHeader, SectionCard, Money, StatusBadge, Field, inputCls, SkeletonRows, EmptyState,
} from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import { InOutChart } from "@/components/app/ui/charts";
import {
  ACCOUNT_TYPES, CHARGE_CATEGORIES, COST_CATEGORIES, TX_TYPES, label,
} from "@/lib/constants";
import { fmtDate, toInputDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Banknote, Download, Landmark, Plus, Smartphone, Trash2, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";

/** Libellés des catégories de mouvements : coûts + charges + loyers / ventes */
const TX_CATEGORY_LABELS: Record<string, string> = {
  ...COST_CATEGORIES,
  ...CHARGE_CATEGORIES,
  LOYER: "Loyer",
  VENTE: "Vente",
  AUTRE: "Autre",
};

type PeriodKey = "12m" | "6m" | "90d" | "30d";

const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: "12m", label: "12 mois" },
  { key: "6m", label: "6 mois" },
  { key: "90d", label: "90 jours" },
  { key: "30d", label: "30 jours" },
];

function fromDate(p: PeriodKey): Date {
  const d = new Date();
  if (p === "6m") d.setMonth(d.getMonth() - 6);
  else if (p === "90d") d.setDate(d.getDate() - 90);
  else if (p === "30d") d.setDate(d.getDate() - 30);
  else d.setFullYear(d.getFullYear() - 1);
  return d;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

async function invalidateAll(qc: QueryClient) {
  await Promise.all(
    [["tx"], ["accounts"], ["dashboard"], ["properties"], ["alerts"]].map((key) =>
      qc.invalidateQueries({ queryKey: key })
    )
  );
}

export function FinancesView() {
  const qc = useQueryClient();
  const createKind = useApp((s) => s.createKind);
  const openCreate = useApp((s) => s.openCreate);
  const [createOpen, setCreateOpen] = React.useState(false);

  // Intention globale « Nouveau mouvement » (bouton Nouveau du shell)
  React.useEffect(() => {
    if (createKind === "tx") {
      setCreateOpen(true);
      openCreate(null);
    }
  }, [createKind, openCreate]);

  const [period, setPeriod] = React.useState<PeriodKey>("12m");
  const kpiFromIso = React.useMemo(() => fromDate("12m").toISOString(), []);
  const periodFromIso = React.useMemo(() => fromDate(period).toISOString(), [period]);

  const { data: kpiData, isLoading: kpiLoading } = useQuery({
    queryKey: ["tx", "12m"],
    queryFn: () => apiGet<{ txs: TxItem[] }>(`/api/tx?from=${encodeURIComponent(kpiFromIso)}`),
  });
  const { data: txData, isLoading: txLoading } = useQuery({
    queryKey: ["tx", period],
    queryFn: () => apiGet<{ txs: TxItem[] }>(`/api/tx?from=${encodeURIComponent(periodFromIso)}`),
  });
  const { data: accData, isLoading: accLoading } = useQuery({
    queryKey: ["accounts"],
    queryFn: () => apiGet<{ accounts: AccountItem[] }>("/api/accounts"),
  });
  const { data: propsData } = useQuery({
    queryKey: ["properties"],
    queryFn: () => apiGet<{ properties: PropertyItem[] }>("/api/properties"),
  });

  const txs = txData?.txs ?? [];
  const accounts = accData?.accounts ?? [];
  const roots = (propsData?.properties ?? []).filter((p) => !p.parentId);

  // KPI (fenêtre fixe de 12 mois)
  const kpis = React.useMemo(() => {
    let inSum = 0;
    let outSum = 0;
    for (const t of kpiData?.txs ?? []) {
      if (t.type === "IN") inSum += t.amount;
      else outSum += t.amount;
    }
    return { inSum, outSum, net: inSum - outSum };
  }, [kpiData]);
  const accountsTotal = accounts.reduce((s, a) => s + a.balance, 0);

  // Série mensuelle : loyers encaissés / autres entrées / sorties
  const chartData = React.useMemo(() => {
    const now = new Date();
    const start = fromDate(period);
    const buckets: { key: string; label: string; rents: number; otherIn: number; out: number }[] = [];
    const cur = new Date(start.getFullYear(), start.getMonth(), 1);
    while (cur <= now) {
      const short = cur.toLocaleDateString("fr-FR", { month: "short" });
      const lbl =
        cur.getFullYear() === now.getFullYear() ? short : `${short} ${String(cur.getFullYear()).slice(2)}`;
      buckets.push({
        key: `${cur.getFullYear()}-${pad2(cur.getMonth() + 1)}`,
        label: lbl,
        rents: 0,
        otherIn: 0,
        out: 0,
      });
      cur.setMonth(cur.getMonth() + 1);
    }
    if (buckets.length === 0) {
      buckets.push({
        key: `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`,
        label: now.toLocaleDateString("fr-FR", { month: "short" }),
        rents: 0,
        otherIn: 0,
        out: 0,
      });
    }
    const map = new Map(buckets.map((b) => [b.key, b]));
    for (const t of txs) {
      const d = new Date(t.date);
      if (isNaN(d.getTime())) continue;
      const b = map.get(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`);
      if (!b) continue;
      if (t.type === "OUT") b.out += t.amount;
      else if (t.category === "LOYER") b.rents += t.amount;
      else b.otherIn += t.amount;
    }
    return buckets;
  }, [txs, period]);

  async function removeTx(t: TxItem) {
    if (!confirm(`Supprimer « ${t.label} » ?`)) return;
    try {
      await apiDelete(`/api/tx/${t.id}`);
      toast.success("Mouvement supprimé");
      await invalidateAll(qc);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    }
  }

  const columns: Column<TxItem>[] = [
    {
      key: "date",
      label: "Date",
      sortValue: (t) => t.date,
      render: (t) => <span className="tnum whitespace-nowrap">{fmtDate(t.date)}</span>,
    },
    {
      key: "type",
      label: "Type",
      align: "center",
      sortValue: (t) => t.type,
      render: (t) => (
        <StatusBadge
          label={label(TX_TYPES, t.type)}
          tone={t.type === "IN" ? "success" : "danger"}
        />
      ),
    },
    {
      key: "category",
      label: "Catégorie",
      sortValue: (t) => label(TX_CATEGORY_LABELS, t.category),
      hideBelow: "sm",
      render: (t) => <span className="text-muted-foreground">{label(TX_CATEGORY_LABELS, t.category)}</span>,
    },
    {
      key: "label",
      label: "Libellé",
      sortValue: (t) => t.label,
      render: (t) => <span className="font-medium">{t.label}</span>,
    },
    {
      key: "property",
      label: "Bien",
      sortValue: (t) => t.propertyName ?? "",
      hideBelow: "md",
      render: (t) => <span className="text-muted-foreground">{t.propertyName ?? "—"}</span>,
    },
    {
      key: "account",
      label: "Compte",
      sortValue: (t) => t.accountName ?? "",
      hideBelow: "md",
      render: (t) => <span className="text-muted-foreground">{t.accountName ?? "—"}</span>,
    },
    {
      key: "amount",
      label: "Montant",
      align: "right",
      sortValue: (t) => (t.type === "IN" ? t.amount : -t.amount),
      render: (t) => (
        <Money value={t.type === "IN" ? t.amount : -t.amount} colored className="font-medium" />
      ),
    },
    {
      key: "actions",
      label: "",
      align: "right",
      width: "56px",
      render: (t) =>
        t.refType === "OTHER" ? (
          <button
            onClick={() => removeTx(t)}
            title="Supprimer"
            aria-label={`Supprimer le mouvement ${t.label}`}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
          </button>
        ) : null,
    },
  ];

  // Export CSV côté client (mouvements de la période affichée)
  function exportCsv() {
    const rows = txs;
    if (rows.length === 0) {
      toast.info("Aucun mouvement à exporter sur la période sélectionnée.");
      return;
    }
    const esc = (s: string) => s.replace(/;/g, ",").replace(/[\r\n]+/g, " ");
    const head = "Date;Type;Catégorie;Libellé;Bien;Compte;Montant";
    const lines = rows.map((t) =>
      [
        toInputDate(t.date),
        t.type === "IN" ? "Entrée" : "Sortie",
        esc(label(TX_CATEGORY_LABELS, t.category)),
        esc(t.label),
        esc(t.propertyName ?? ""),
        esc(t.accountName ?? ""),
        String(t.type === "IN" ? t.amount : -t.amount),
      ].join(";")
    );
    const csv = `\uFEFF${[head, ...lines].join("\n")}`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const d = new Date();
    a.href = url;
    a.download = `finances-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success("Export CSV téléchargé");
  }

  const accountIcon = (type: string) =>
    type === "BANK" ? Landmark : type === "MOBILE_MONEY" ? Smartphone : Banknote;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Finances — entrées et sorties"
        subtitle="Trésorerie consolidée du portefeuille : loyers encaissés, autres entrées et sorties"
        actions={
          <>
            <Button variant="outline" onClick={exportCsv}>
              <Download className="size-4" /> Exporter CSV
            </Button>
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" /> Nouveau mouvement
            </Button>
          </>
        }
      />

      {/* KPI */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Entrées 12 mois"
          value={<Money value={kpis.inSum} short />}
          tone="in"
          hint="Loyers et autres encaissements"
          loading={kpiLoading}
        />
        <KpiCard
          label="Sorties 12 mois"
          value={<Money value={kpis.outSum} short />}
          tone="out"
          hint="Charges, coûts et dépenses"
          loading={kpiLoading}
        />
        <KpiCard
          label="Solde net 12 mois"
          value={<Money value={kpis.net} short colored />}
          hint="Entrées − sorties"
          loading={kpiLoading}
        />
        <KpiCard
          label="Total comptes"
          value={<Money value={accountsTotal} short />}
          hint={`${accounts.length} compte${accounts.length > 1 ? "s" : ""} de trésorerie`}
          loading={accLoading}
        />
      </div>

      {/* Comptes */}
      <SectionCard title="Comptes de trésorerie" subtitle="Soldes consolidés" bodyClassName="p-4">
        {accLoading ? (
          <SkeletonRows rows={2} />
        ) : accounts.length === 0 ? (
          <EmptyState
            icon={Wallet}
            title="Aucun compte"
            hint="Créez un compte de caisse, banque ou mobile money pour suivre la trésorerie."
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {accounts.map((a) => {
              const Icon = accountIcon(a.type);
              return (
                <div
                  key={a.id}
                  className="flex items-center justify-between gap-3 rounded-[10px] border bg-background/60 px-4 py-3"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary">
                      <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13.5px] font-medium leading-tight">{a.name}</span>
                      <span className="block text-[11.5px] text-muted-foreground">
                        {label(ACCOUNT_TYPES, a.type)}
                      </span>
                    </span>
                  </span>
                  <Money value={a.balance} className="font-medium" />
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>

      {/* Graphique + période */}
      <SectionCard
        title="Entrées et sorties"
        subtitle="Agrégation mensuelle sur la période sélectionnée"
        actions={
          <div className="flex items-center gap-1 rounded-md border p-0.5" role="group" aria-label="Période">
            {PERIODS.map((p) => (
              <button
                key={p.key}
                onClick={() => setPeriod(p.key)}
                aria-pressed={period === p.key}
                className={cn(
                  "rounded-sm px-2.5 py-1 text-[12px] transition-colors",
                  period === p.key ? "bg-secondary font-medium" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
        }
        bodyClassName="p-3 pb-4"
      >
        {txLoading ? <SkeletonRows rows={5} /> : <InOutChart data={chartData} />}
      </SectionCard>

      {/* Mouvements */}
      <SectionCard
        title="Mouvements"
        subtitle={`${txs.length} mouvement${txs.length > 1 ? "s" : ""} sur la période — seuls les mouvements libres sont supprimables`}
        bodyClassName="p-4"
      >
        <DataTable
          rows={txs}
          getId={(t) => t.id}
          loading={txLoading}
          searchable
          searchPlaceholder="Rechercher un mouvement…"
          emptyIcon={Wallet}
          emptyTitle="Aucun mouvement"
          emptyHint="Enregistrez une entrée ou une sortie pour suivre la trésorerie."
          emptyAction={
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" /> Nouveau mouvement
            </Button>
          }
          columns={columns}
          initialSort={{ key: "date", dir: "desc" }}
          pageSize={12}
        />
      </SectionCard>

      <TxCreateDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        accounts={accounts}
        roots={roots}
        loadingAccounts={accLoading}
      />
    </div>
  );
}

/* ————— Dialog de création d'un mouvement financier ————— */
function TxCreateDialog({
  open,
  onClose,
  accounts,
  roots,
  loadingAccounts,
}: {
  open: boolean;
  onClose: () => void;
  accounts: AccountItem[];
  roots: PropertyItem[];
  loadingAccounts: boolean;
}) {
  const qc = useQueryClient();
  const [type, setType] = React.useState<"IN" | "OUT">("IN");
  const [form, setForm] = React.useState({
    category: "LOYER",
    label: "",
    amount: "",
    date: toInputDate(new Date()),
    accountId: "",
    propertyId: "",
    notes: "",
  });
  const [busy, setBusy] = React.useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  function switchType(next: "IN" | "OUT") {
    setType(next);
    setForm((f) => ({ ...f, category: next === "IN" ? "LOYER" : "OTHER" }));
  }

  async function save() {
    if (!form.label.trim() || !form.amount) {
      toast.error("Libellé et montant sont requis.");
      return;
    }
    setBusy(true);
    try {
      await apiPost<{ id: string }>("/api/tx", {
        type,
        category: form.category,
        label: form.label.trim(),
        amount: Number(form.amount),
        date: form.date || undefined,
        accountId: form.accountId || undefined,
        propertyId: form.propertyId || undefined,
        notes: form.notes || undefined,
        currency: "GNF",
      });
      toast.success(type === "IN" ? "Entrée enregistrée" : "Sortie enregistrée");
      await invalidateAll(qc);
      onClose();
      setForm((f) => ({
        ...f,
        category: type === "IN" ? "LOYER" : "OTHER",
        label: "",
        amount: "",
        date: toInputDate(new Date()),
        accountId: "",
        propertyId: "",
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
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Nouveau mouvement</DialogTitle>
          <DialogDescription>
            Entrée ou sortie de trésorerie — le solde du compte sélectionné est ajusté automatiquement.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Type" required className="col-span-2">
            <div className="flex items-center gap-1 rounded-md border p-0.5" role="group" aria-label="Type de mouvement">
              <button
                type="button"
                onClick={() => switchType("IN")}
                aria-pressed={type === "IN"}
                className={cn(
                  "flex-1 rounded-sm px-3 py-1.5 text-[13px] transition-colors",
                  type === "IN" ? "bg-success/10 font-medium text-success" : "text-muted-foreground hover:text-foreground"
                )}
              >
                Entrée
              </button>
              <button
                type="button"
                onClick={() => switchType("OUT")}
                aria-pressed={type === "OUT"}
                className={cn(
                  "flex-1 rounded-sm px-3 py-1.5 text-[13px] transition-colors",
                  type === "OUT" ? "bg-destructive/10 font-medium text-destructive" : "text-muted-foreground hover:text-foreground"
                )}
              >
                Sortie
              </button>
            </div>
          </Field>
          <Field label="Catégorie" required className="col-span-2">
            <select value={form.category} onChange={(e) => set("category", e.target.value)} className={inputCls}>
              {type === "IN" ? (
                <>
                  <option value="LOYER">Loyer</option>
                  <option value="AUTRE">Autre</option>
                </>
              ) : (
                <>
                  {Object.entries(CHARGE_CATEGORIES).map(([v, l]) => (
                    <option key={v} value={v}>{l}</option>
                  ))}
                  <option value="AUTRE">Autre</option>
                </>
              )}
            </select>
          </Field>
          <Field label="Libellé" required className="col-span-2">
            <input
              value={form.label}
              onChange={(e) => set("label", e.target.value)}
              className={inputCls}
              placeholder={type === "IN" ? "Ex. Loyer — Appartement 2A" : "Ex. Carburant groupe électrogène"}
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
          <Field label="Date">
            <input type="date" value={form.date} onChange={(e) => set("date", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Compte" optional>
            <select
              value={form.accountId}
              onChange={(e) => set("accountId", e.target.value)}
              className={inputCls}
              disabled={loadingAccounts}
            >
              <option value="">— Aucun compte —</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Bien concerné" optional>
            <select value={form.propertyId} onChange={(e) => set("propertyId", e.target.value)} className={inputCls}>
              <option value="">— Aucun bien —</option>
              {roots.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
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
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={busy}>Enregistrer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
