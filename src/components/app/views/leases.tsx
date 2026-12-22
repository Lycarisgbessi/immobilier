"use client";

// ————— Baux : création guidée, échéanciers, statuts, encaissements —————
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiPatch } from "@/lib/client";
import { useApp } from "@/lib/store";
import type {
  LeaseItem, DueItem, PaymentItem, PropertyItem, TenantItem, InvoiceItem,
} from "@/lib/types";
import { fmtDate, fmtDateLong, fmtMoney, toInputDate, parseInputDate } from "@/lib/format";
import {
  LEASE_STATUS, LEASE_STATUS_TONE, DUE_STATUS, DUE_STATUS_TONE, PAYMENT_METHODS, PROPERTY_TYPES, label,
} from "@/lib/constants";
import {
  KpiCard, PageHeader, SectionCard, Money, StatusBadge, Field, inputCls, useCanWrite,
} from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  FileSignature, Plus, CalendarClock, ShieldCheck, Ban, RefreshCw, Building2, Receipt, Users,
  Printer, BellRing, Download,
} from "lucide-react";
import { toCsv, downloadCsv } from "@/lib/csv";
import { cn } from "@/lib/utils";
import { PaymentDialog } from "./rents";
import { LeasePrintDialog, ReminderPrintDialog, type LeasePrintData } from "./doc-templates";

/* Libellés de périodicité (bail) — absent des constantes partagées */
const FREQUENCIES: Record<string, string> = {
  MONTHLY: "Mensuel",
  QUARTERLY: "Trimestriel",
  YEARLY: "Annuel",
};

const RENEWALS: Record<string, string> = {
  TACIT: "Tacite",
  FIXED: "Ferme",
};

interface LeaseDetailData {
  lease: LeaseItem & {
    tenantPhone?: string | null;
    /** Renvoyé par GET /api/leases/:id — date de restitution de la caution */
    depositReturnedAt?: string | null;
  };
  dues: DueItem[];
  payments: (PaymentItem | { method?: string })[];
}

/**
 * GET /api/leases/:id — avec repli : tant que la relation Prisma Payment ↔ Invoice
 * est absente du schéma (bug signalé au worklog 10-a), l'include `invoice` renvoie
 * 500. On recompose alors le détail depuis /api/leases + /api/dues + /api/invoices.
 */
async function fetchLeaseDetail(id: string): Promise<LeaseDetailData> {
  try {
    return await apiGet<LeaseDetailData>(`/api/leases/${id}`);
  } catch (e) {
    const [{ leases }, { dues }, { invoices }] = await Promise.all([
      apiGet<{ leases: LeaseItem[] }>("/api/leases"),
      apiGet<{ dues: DueItem[] }>("/api/dues"),
      apiGet<{ invoices: InvoiceItem[] }>("/api/invoices"),
    ]);
    const lease = leases.find((l) => l.id === id);
    if (!lease) throw e;
    return {
      lease,
      dues: dues
        .filter((d) => d.leaseId === id)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
      payments: invoices
        .filter((i) => i.leaseId === id && i.type === "RECEIPT" && i.status === "PAID")
        .map((i) => ({
          id: i.paymentId ?? i.id,
          leaseId: id,
          dueId: null,
          propertyId: i.propertyId ?? null,
          propertyName: i.propertyName ?? null,
          tenantName: i.tenantName ?? null,
          amount: i.subtotal,
          currency: i.currency,
          method: "",
          reference: null,
          date: i.date,
          notes: null,
          invoiceNumber: i.number,
        })),
    };
  }
}

/* ——— Écran principal ——— */

export function LeasesView() {
  const canWrite = useCanWrite();
  const createKind = useApp((s) => s.createKind);
  const openCreate = useApp((s) => s.openCreate);
  const leaseIdFromNav = useApp((s) => s.leaseId);

  const [statusFilter, setStatusFilter] = React.useState("");
  const [detailId, setDetailId] = React.useState<string | null>(null);
  const [createOpen, setCreateOpen] = React.useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["leases"],
    queryFn: () => apiGet<{ leases: LeaseItem[] }>("/api/leases"),
  });
  const { data: duesData } = useQuery({
    queryKey: ["dues"],
    queryFn: () => apiGet<{ dues: DueItem[] }>("/api/dues"),
  });

  // Intention globale : « Nouveau » → « Un bail » (aussi déclenché depuis le module Biens)
  React.useEffect(() => {
    if (createKind === "lease") {
      setCreateOpen(true);
      openCreate(null);
    }
  }, [createKind, openCreate]);

  // Navigation depuis la palette de commandes : ouvrir la fiche du bail cibé
  React.useEffect(() => {
    if (leaseIdFromNav) {
      setDetailId(leaseIdFromNav);
      useApp.setState({ leaseId: null });
    }
  }, [leaseIdFromNav]);

  const leases = data?.leases ?? [];
  const dues = duesData?.dues ?? [];

  /* KPI */
  const active = leases.filter((l) => l.status === "ACTIVE");
  const monthlyActive = active.filter((l) => l.frequency === "MONTHLY");
  const monthlyTotal = monthlyActive.reduce((s, l) => s + l.rentAmount, 0);
  const deposits = active.reduce((s, l) => s + l.deposit, 0);
  const lateRows = dues.filter((d) => d.status === "LATE" || d.status === "PARTIAL");
  const lateAmount = lateRows.reduce((s, d) => s + (d.amount - d.paidAmount), 0);

  const filtered = React.useMemo(
    () => (statusFilter ? leases.filter((l) => l.status === statusFilter) : leases),
    [leases, statusFilter]
  );

  /* Export CSV des baux affichés (filtre statut appliqué) — ba-AAAAAMJJ.csv */
  function exportCsv() {
    if (filtered.length === 0) {
      toast.info("Aucun bail à exporter.");
      return;
    }
    const csv = toCsv(
      [
        "Nom du bien", "Locataire", "Début", "Fin", "Renouvellement", "Loyer", "Charges",
        "Périodicité", "Jour d'échéance", "Dépôt de garantie", "Statut",
      ],
      filtered.map((l) => [
        l.propertyName,
        l.tenantName,
        toInputDate(l.startDate),
        toInputDate(l.endDate),
        label(RENEWALS, l.renewal),
        l.rentAmount,
        l.chargesAmount,
        label(FREQUENCIES, l.frequency),
        l.dueDay,
        l.deposit,
        label(LEASE_STATUS, l.status),
      ])
    );
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    downloadCsv(`baux-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.csv`, csv);
    toast.success("Export CSV téléchargé");
  }

  const columns: Column<LeaseItem>[] = [
    {
      key: "tenantName",
      label: "Locataire",
      sortValue: (l) => l.tenantName,
      render: (l) => <span className="font-medium">{l.tenantName}</span>,
    },
    {
      key: "propertyName",
      label: "Bien / Unité",
      sortValue: (l) => l.propertyName,
      render: (l) => (
        <span className="flex items-center gap-2">
          <Building2 className="size-3.5 shrink-0 text-muted-foreground" />
          {l.propertyName}
        </span>
      ),
    },
    {
      key: "rentAmount",
      label: "Loyer",
      align: "right",
      sortValue: (l) => l.rentAmount,
      render: (l) => <Money value={l.rentAmount} />,
    },
    {
      key: "frequency",
      label: "Périodicité",
      hideBelow: "md",
      sortValue: (l) => l.frequency,
      render: (l) => label(FREQUENCIES, l.frequency),
    },
    {
      key: "period",
      label: "Période",
      hideBelow: "lg",
      sortValue: (l) => l.startDate,
      render: (l) => (
        <span className="tnum text-[12.5px] text-muted-foreground">
          {fmtDate(l.startDate)} → {fmtDate(l.endDate)}
        </span>
      ),
    },
    {
      key: "dueDay",
      label: "Échéance le",
      align: "center",
      hideBelow: "md",
      sortValue: (l) => l.dueDay,
      render: (l) => <span className="tnum text-[12.5px]">le {l.dueDay}</span>,
    },
    {
      key: "status",
      label: "Statut",
      align: "center",
      sortValue: (l) => l.status,
      render: (l) => (
        <StatusBadge label={label(LEASE_STATUS, l.status)} tone={LEASE_STATUS_TONE[l.status] ?? "neutral"} />
      ),
    },
    {
      key: "lateCount",
      label: "Retards",
      align: "right",
      sortValue: (l) => l.lateCount ?? 0,
      render: (l) =>
        (l.lateCount ?? 0) > 0 ? (
          <span className="tnum font-medium text-destructive">{l.lateCount}</span>
        ) : (
          <span className="tnum text-muted-foreground">0</span>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Baux"
        subtitle={`${leases.length} bail${leases.length > 1 ? "x" : ""} — locations, échéanciers et renouvellements`}
        actions={
          <>
            <Button variant="outline" onClick={exportCsv}>
              <Download className="size-4" /> Exporter CSV
            </Button>
            {canWrite && (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="size-4" /> Nouveau bail
              </Button>
            )}
          </>
        }
      />

      {/* KPI */}
      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="lux-skeleton h-[104px] rounded-[10px] border bg-card" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard
            label="Baux actifs"
            value={active.length}
            hint={`${leases.length} bail${leases.length > 1 ? "x" : ""} au total`}
          />
          <KpiCard
            label="Loyer mensuel total"
            value={<Money value={monthlyTotal} short />}
            hint={`${monthlyActive.length} bail${monthlyActive.length > 1 ? "x" : ""} actif${monthlyActive.length > 1 ? "s" : ""} mensuel${monthlyActive.length > 1 ? "s" : ""}`}
            tone="in"
          />
          <KpiCard
            label="Cautions détenues"
            value={<Money value={deposits} short />}
            hint="Dépôts de garantie des baux actifs"
          />
          <KpiCard
            label="Échéances en retard"
            value={<Money value={lateAmount} short />}
            hint={`${lateRows.length} échéance${lateRows.length > 1 ? "s" : ""} impayée${lateRows.length > 1 ? "s" : ""} ou partielle`}
            tone="out"
          />
        </div>
      )}

      <SectionCard bodyClassName="p-4">
        {/* Filtres statut */}
        <div className="flex flex-wrap items-center gap-1.5 pb-3">
          {[
            { value: "", label: "Tous" },
            { value: "ACTIVE", label: "Actif" },
            { value: "TO_RENEW", label: "À renouveler" },
            { value: "TERMINATED", label: "Résilié" },
            { value: "ENDED", label: "Terminé" },
          ].map((f) => (
            <button
              key={f.value}
              onClick={() => setStatusFilter(f.value)}
              className={cn(
                "h-7 rounded-md border px-2.5 text-[12px] transition-colors",
                statusFilter === f.value
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-secondary"
              )}
            >
              {f.label}
            </button>
          ))}
        </div>

        <DataTable
          rows={filtered}
          getId={(l) => l.id}
          loading={isLoading}
          onRowClick={(l) => setDetailId(l.id)}
          searchable
          searchPlaceholder="Rechercher un locataire, un bien…"
          columns={columns}
          initialSort={{ key: "startDate", dir: "desc" }}
          pageSize={10}
          emptyIcon={FileSignature}
          emptyTitle={statusFilter ? "Aucun bail avec ce statut" : "Aucun bail"}
          emptyHint="Créez un bail : le bien, le locataire et le loyer suffisent — l'échéancier est généré automatiquement."
          emptyAction={
            canWrite ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="size-4" /> Nouveau bail
              </Button>
            ) : undefined
          }
        />
      </SectionCard>

      <LeaseDetailDialog leaseId={detailId} onClose={() => setDetailId(null)} />
      <LeaseCreateDialog open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}

/* ——— Dialog de détail de bail ——— */

function LeaseDetailDialog({
  leaseId,
  onClose,
}: {
  leaseId: string | null;
  onClose: () => void;
}) {
  const canWrite = useCanWrite();
  const qc = useQueryClient();
  const [busy, setBusy] = React.useState(false);
  const [depositBusy, setDepositBusy] = React.useState(false);
  const [payDue, setPayDue] = React.useState<DueItem | null>(null);
  const [printOpen, setPrintOpen] = React.useState(false);
  const [reminderOpen, setReminderOpen] = React.useState(false);

  const open = !!leaseId;
  const { data, isLoading } = useQuery({
    queryKey: ["lease", leaseId],
    queryFn: () => fetchLeaseDetail(leaseId!),
    enabled: open,
  });

  const l = data?.lease;
  const activeLease = l?.status === "ACTIVE" || l?.status === "TO_RENEW";

  // Données complémentaires du document imprimable (chargées à l'ouverture seulement)
  const { data: propData } = useQuery({
    queryKey: ["property", l?.propertyId],
    queryFn: () =>
      apiGet<{ property: { owner?: { name: string } | null } }>(`/api/properties/${l!.propertyId}`),
    enabled: open && printOpen && !!l?.propertyId,
  });
  const { data: tenantData } = useQuery({
    queryKey: ["tenant", l?.tenantId],
    queryFn: () => apiGet<{ tenant: { idNumber?: string | null } }>(`/api/tenants/${l!.tenantId}`),
    enabled: open && printOpen && !!l?.tenantId,
  });

  // Échéances impayées du bail (reste dû > 0) — lettre de relance
  const unpaidDues = React.useMemo(
    () =>
      (data?.dues ?? [])
        .filter((d) => d.amount - d.paidAmount > 0)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [data]
  );

  const leasePrintData: LeasePrintData | null =
    l != null
      ? {
          lease: l,
          ownerName: propData?.property?.owner?.name ?? null,
          tenantIdNumber: tenantData?.tenant?.idNumber ?? null,
        }
      : null;

  async function patchStatus(status: "TO_RENEW" | "TERMINATED") {
    if (!l) return;
    if (status === "TERMINATED") {
      const ok = window.confirm(
        `Résilier le bail de « ${l.tenantName} » ?\n\nL'unité sera libérée et les échéances à venir non payées seront supprimées. Cette action est définitive.`
      );
      if (!ok) return;
    }
    setBusy(true);
    try {
      await apiPatch(`/api/leases/${l.id}`, { status });
      toast.success(
        status === "TO_RENEW"
          ? "Bail marqué à renouveler"
          : "Bail résilié — unité libérée, échéances à venir supprimées"
      );
      await qc.invalidateQueries({ queryKey: ["leases"] });
      await qc.invalidateQueries({ queryKey: ["lease", l.id] });
      await qc.invalidateQueries({ queryKey: ["dues"] });
      await qc.invalidateQueries({ queryKey: ["properties"] });
      await qc.invalidateQueries({ queryKey: ["dashboard"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur de mise à jour");
    } finally {
      setBusy(false);
    }
  }

  /** Restitution de caution : sortie de trésorerie enregistrée côté serveur */
  async function returnDeposit() {
    if (!l) return;
    const ok = window.confirm(
      `Restituer la caution de « ${l.tenantName} » ?\n\nUne sortie de trésorerie de ${fmtMoney(l.deposit)} sera enregistrée.`
    );
    if (!ok) return;
    setDepositBusy(true);
    try {
      await apiPatch(`/api/leases/${l.id}`, { action: "return_deposit" });
      toast.success("Caution restituée — sortie de trésorerie enregistrée");
      await qc.invalidateQueries({ queryKey: ["lease", l.id] });
      await qc.invalidateQueries({ queryKey: ["leases"] });
      await qc.invalidateQueries({ queryKey: ["accounts"] });
      await qc.invalidateQueries({ queryKey: ["tx"] });
      await qc.invalidateQueries({ queryKey: ["dashboard"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur de restitution de la caution");
    } finally {
      setDepositBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="font-display text-[24px] font-medium">
            {l?.tenantName ?? "Bail"}
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-2">
            <StatusBadge label={label(LEASE_STATUS, l?.status)} tone={LEASE_STATUS_TONE[l?.status ?? ""] ?? "neutral"} />
            <span>{l?.propertyName}</span>
            {l?.tenantPhone && <span className="tnum text-[12.5px] text-muted-foreground">{l.tenantPhone}</span>}
          </DialogDescription>
        </DialogHeader>

        {isLoading || !l || !data ? (
          <div className="space-y-2.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="lux-skeleton h-10 rounded-md bg-secondary" style={{ opacity: 1 - i * 0.12 }} />
            ))}
          </div>
        ) : (
          <div className="space-y-5">
            {/* Conditions */}
            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-[10px] border bg-secondary/40 p-4 text-[13px] sm:grid-cols-3">
              <InfoCell label="Période" value={`${fmtDateLong(l.startDate)} → ${fmtDateLong(l.endDate)}`} className="sm:col-span-2" />
              <InfoCell label="Périodicité" value={`${label(FREQUENCIES, l.frequency)} — échéance le ${l.dueDay}`} />
              <InfoCell
                label="Loyer"
                value={<Money value={l.rentAmount} />}
              />
              <InfoCell
                label="Charges locatives"
                value={l.chargesAmount > 0 ? <Money value={l.chargesAmount} /> : "—"}
              />
              <InfoCell label="Charges incluses" value={l.chargesIncluded ? "Oui" : "Non"} />
              <InfoCell label="Avance" value={l.advance > 0 ? <Money value={l.advance} /> : "—"} />
              <InfoCell label="Renouvellement" value={label(RENEWALS, l.renewal)} />
              {l.clauses && (
                <div className="sm:col-span-2 sm:col-start-1">
                  <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Clauses particulières</p>
                  <p className="mt-1 whitespace-pre-line text-[13px] text-muted-foreground">{l.clauses}</p>
                </div>
              )}
            </div>

            {/* Dépôt de garantie */}
            {l.deposit > 0 && (
              <section className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border bg-secondary/40 p-4">
                <div className="flex items-center gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-full border bg-background">
                    <ShieldCheck className="size-4 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Dépôt de garantie</p>
                    <p className="mt-0.5 text-[14px] font-medium">
                      <Money value={l.deposit} />
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {l.depositReturnedAt ? (
                    <StatusBadge label={`Restituée le ${fmtDate(l.depositReturnedAt)}`} tone="success" />
                  ) : (
                    <StatusBadge label="Détenue" tone="accent" />
                  )}
                  {!l.depositReturnedAt && activeLease && canWrite && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 text-[12.5px]"
                      onClick={returnDeposit}
                      disabled={depositBusy}
                    >
                      Restituer la caution
                    </Button>
                  )}
                </div>
              </section>
            )}

            {/* Échéancier */}
            <section className="rounded-[10px] border">
              <header className="flex items-center gap-2 border-b px-4 py-2.5">
                <CalendarClock className="size-3.5 text-muted-foreground" />
                <h3 className="text-[13px] font-medium">
                  Échéancier{" "}
                  <span className="text-muted-foreground">
                    ({data.dues.length} échéance{data.dues.length > 1 ? "s" : ""} ·{" "}
                    {data.dues.filter((d) => d.status === "PAID").length} payée
                    {data.dues.filter((d) => d.status === "PAID").length > 1 ? "s" : ""})
                  </span>
                </h3>
              </header>
              <div className="max-h-72 overflow-y-auto p-2">
                {data.dues.length === 0 ? (
                  <p className="px-2 py-3 text-[13px] text-muted-foreground">Aucune échéance générée.</p>
                ) : (
                  <table className="w-full border-collapse text-[12.5px]">
                    <thead className="sticky top-0 z-10">
                      <tr className="border-b bg-secondary/70 backdrop-blur">
                        <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Échéance</th>
                        <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Montant</th>
                        <th className="hidden px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground sm:table-cell">Encaissé</th>
                        <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Reste</th>
                        <th className="px-3 py-2 text-center text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Statut</th>
                        <th className="px-3 py-2" aria-label="Actions" />
                      </tr>
                    </thead>
                    <tbody>
                      {data.dues.map((d) => {
                        const reste = d.amount - d.paidAmount;
                        return (
                          <tr key={d.id} className="border-b last:border-0 hover:bg-secondary/40">
                            <td className="tnum px-3 py-2">{fmtDate(d.dueDate)}</td>
                            <td className="px-3 py-2 text-right"><Money value={d.amount} /></td>
                            <td className="hidden px-3 py-2 text-right sm:table-cell">
                              <Money value={d.paidAmount} className="text-muted-foreground" />
                            </td>
                            <td className="px-3 py-2 text-right">
                              {reste > 0 ? (
                                <Money value={reste} className="font-medium text-destructive" />
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-center">
                              <StatusBadge label={label(DUE_STATUS, d.status)} tone={DUE_STATUS_TONE[d.status] ?? "neutral"} />
                            </td>
                            <td className="px-3 py-1.5 text-right">
                              {reste > 0 && canWrite && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-7 text-[12px]"
                                  onClick={() => setPayDue(d)}
                                  aria-label={`Encaisser l'échéance du ${fmtDate(d.dueDate)}`}
                                >
                                  Encaisser
                                </Button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </section>

            {/* Paiements reçus */}
            <section className="rounded-[10px] border">
              <header className="flex items-center gap-2 border-b px-4 py-2.5">
                <Receipt className="size-3.5 text-muted-foreground" />
                <h3 className="text-[13px] font-medium">
                  Paiements reçus <span className="text-muted-foreground">({data.payments.length})</span>
                </h3>
              </header>
              <div className="max-h-44 overflow-y-auto p-2">
                {data.payments.length === 0 ? (
                  <p className="px-2 py-3 text-[13px] text-muted-foreground">Aucun paiement enregistré pour ce bail.</p>
                ) : (
                  (data.payments as PaymentItem[]).map((p) => (
                    <div
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md px-2 py-1.5 text-[13px] transition-colors hover:bg-secondary/50"
                    >
                      <div className="flex items-center gap-3">
                        <span className="tnum w-20 text-[12.5px] text-muted-foreground">{fmtDate(p.date)}</span>
                        <span>{label(PAYMENT_METHODS, p.method)}</span>
                        {p.reference && (
                          <span className="hidden text-[12px] text-muted-foreground md:inline">réf. {p.reference}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        {p.invoiceNumber && <span className="tnum text-[12px] text-muted-foreground">{p.invoiceNumber}</span>}
                        <Money value={p.amount} />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        )}

        <DialogFooter className="sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => setPrintOpen(true)} disabled={!l}>
              <Printer className="size-4" /> Imprimer le bail
            </Button>
            <Button
              variant="outline"
              onClick={() => setReminderOpen(true)}
              disabled={!l || unpaidDues.length === 0}
              title={unpaidDues.length === 0 ? "Aucune échéance impayée sur ce bail" : undefined}
            >
              <BellRing className="size-4" /> Relance
            </Button>
            {canWrite && (
              <Button
                variant="outline"
                onClick={() => patchStatus("TERMINATED")}
                disabled={!l || busy || !activeLease}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Ban className="size-4" /> Résilier
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={onClose}>Fermer</Button>
            {canWrite && (
            <Button
              variant="outline"
              onClick={() => patchStatus("TO_RENEW")}
              disabled={!l || busy || l.status !== "ACTIVE"}
            >
              <RefreshCw className="size-4" /> Marquer à renouveler
            </Button>
            )}
          </div>
        </DialogFooter>

        <PaymentDialog
          open={!!payDue}
          due={payDue}
          onClose={() => setPayDue(null)}
        />
        <LeasePrintDialog open={printOpen} data={leasePrintData} onClose={() => setPrintOpen(false)} />
        <ReminderPrintDialog
          open={reminderOpen}
          onClose={() => setReminderOpen(false)}
          tenantName={l?.tenantName ?? ""}
          propertyName={l?.propertyName}
          dues={unpaidDues}
        />
      </DialogContent>
    </Dialog>
  );
}

function InfoCell({
  label: cellLabel,
  value,
  className,
}: {
  label: string;
  value: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">{cellLabel}</p>
      <p className="mt-0.5">{value}</p>
    </div>
  );
}

/* ——— Dialog de création guidée ——— */

function LeaseCreateDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [busy, setBusy] = React.useState(false);
  const [quickTenant, setQuickTenant] = React.useState(false);
  const [quickForm, setQuickForm] = React.useState({ name: "", phone: "" });
  const [quickBusy, setQuickBusy] = React.useState(false);
  const [endMode, setEndMode] = React.useState<"months" | "date">("months");

  const [form, setForm] = React.useState({
    propertyId: "", tenantId: "", rentAmount: "", chargesAmount: "", chargesIncluded: false,
    frequency: "MONTHLY", dueDay: "5", startDate: toInputDate(new Date()),
    months: "12", endDate: "", renewalTacit: true, deposit: "", advance: "",
    clauses: "", notes: "",
  });
  const set = (k: string, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));

  React.useEffect(() => {
    if (!open) return;
    setForm({
      propertyId: "", tenantId: "", rentAmount: "", chargesAmount: "", chargesIncluded: false,
      frequency: "MONTHLY", dueDay: "5", startDate: toInputDate(new Date()),
      months: "12", endDate: "", renewalTacit: true, deposit: "", advance: "",
      clauses: "", notes: "",
    });
    setEndMode("months");
    setQuickTenant(false);
    setQuickForm({ name: "", phone: "" });
  }, [open]);

  const { data: propsData } = useQuery({
    queryKey: ["properties"],
    queryFn: () => apiGet<{ properties: PropertyItem[] }>("/api/properties"),
    enabled: open,
  });
  const { data: tenantsData } = useQuery({
    queryKey: ["tenants"],
    queryFn: () => apiGet<{ tenants: TenantItem[] }>("/api/tenants"),
    enabled: open,
  });

  // Unités disponibles + biens racines non vendus ; unités louées désactivées
  const propertyOptions = React.useMemo(() => {
    const all = propsData?.properties ?? [];
    return all.filter((p) => (p.parentId ? true : p.status !== "SOLD"));
  }, [propsData]);
  const isUnitLocked = (p: PropertyItem) =>
    p.parentId != null && (p.activeLease != null || p.status === "RENTED" || p.status === "SOLD");

  /** Fin de bail = début + durée − 1 jour */
  function computeEndDate(start: string, months: number): string {
    const d = parseInputDate(start);
    if (!d || months <= 0) return "";
    const e = new Date(d.getFullYear(), d.getMonth() + months, d.getDate());
    e.setDate(e.getDate() - 1);
    return toInputDate(e);
  }

  const resolvedEndDate =
    endMode === "months" ? computeEndDate(form.startDate, Number(form.months)) : form.endDate;

  async function createQuickTenant() {
    if (!quickForm.name.trim()) {
      toast.error("Le nom du locataire est requis.");
      return;
    }
    setQuickBusy(true);
    try {
      const { id } = await apiPost<{ id: string }>("/api/tenants", {
        name: quickForm.name.trim(),
        type: "INDIVIDUAL",
        phone: quickForm.phone || undefined,
      });
      await qc.invalidateQueries({ queryKey: ["tenants"] });
      set("tenantId", id);
      setQuickTenant(false);
      setQuickForm({ name: "", phone: "" });
      toast.success("Locataire créé");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur de création");
    } finally {
      setQuickBusy(false);
    }
  }

  async function save() {
    const rentAmount = Number(form.rentAmount);
    if (!form.propertyId) {
      toast.error("Sélectionnez le bien ou l'unité.");
      return;
    }
    if (!form.tenantId) {
      toast.error("Sélectionnez le locataire.");
      return;
    }
    if (!rentAmount || rentAmount <= 0) {
      toast.error("Saisissez un loyer valide.");
      return;
    }
    if (!form.startDate) {
      toast.error("La date de début est requise.");
      return;
    }
    if (!resolvedEndDate) {
      toast.error("Renseignez la durée ou la date de fin du bail.");
      return;
    }
    setBusy(true);
    try {
      const res = await apiPost<{ id: string; duesCreated: number }>("/api/leases", {
        propertyId: form.propertyId,
        tenantId: form.tenantId,
        rentAmount,
        chargesAmount: Number(form.chargesAmount) || 0,
        chargesIncluded: form.chargesIncluded,
        frequency: form.frequency,
        dueDay: Math.max(1, Math.min(28, Number(form.dueDay) || 1)),
        startDate: form.startDate,
        endDate: resolvedEndDate,
        renewal: form.renewalTacit ? "TACIT" : "FIXED",
        deposit: Number(form.deposit) || 0,
        advance: Number(form.advance) || 0,
        clauses: form.clauses || undefined,
        notes: form.notes || undefined,
        status: "ACTIVE",
      });
      toast.success(`Bail créé — ${res.duesCreated} échéance${res.duesCreated > 1 ? "s" : ""} générée${res.duesCreated > 1 ? "s" : ""}`);
      await qc.invalidateQueries({ queryKey: ["leases"] });
      await qc.invalidateQueries({ queryKey: ["dues"] });
      await qc.invalidateQueries({ queryKey: ["properties"] });
      await qc.invalidateQueries({ queryKey: ["dashboard"] });
      await qc.invalidateQueries({ queryKey: ["tenants"] });
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur de création du bail");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>Nouveau bail</DialogTitle>
          <DialogDescription>
            L&apos;échéancier complet est généré automatiquement à la création.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {/* Le bien */}
          <section className="space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              Le bien
            </p>
            <Field label="Bien ou unité à louer" required>
              <select
                value={form.propertyId}
                onChange={(e) => set("propertyId", e.target.value)}
                className={inputCls}
              >
                <option value="">Sélectionner…</option>
                {propertyOptions.map((p) => {
                  const locked = isUnitLocked(p);
                  return (
                    <option key={p.id} value={p.id} disabled={locked}>
                      {p.name} — {label(PROPERTY_TYPES, p.type)}
                      {locked ? " (loué)" : ""}
                    </option>
                  );
                })}
              </select>
            </Field>
          </section>

          {/* Le locataire */}
          <section className="space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              Le locataire
            </p>
            <div className="flex items-end gap-2">
              <Field label="Locataire" required className="flex-1">
                <select value={form.tenantId} onChange={(e) => set("tenantId", e.target.value)} className={inputCls}>
                  <option value="">Sélectionner…</option>
                  {(tenantsData?.tenants ?? []).map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </Field>
              <Button variant="outline" className="h-9" onClick={() => setQuickTenant((v) => !v)}>
                <Users className="size-4" /> Nouveau
              </Button>
            </div>
            {quickTenant && (
              <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 rounded-md border bg-secondary/40 p-3">
                <Field label="Nom" required>
                  <input
                    value={quickForm.name}
                    onChange={(e) => setQuickForm((f) => ({ ...f, name: e.target.value }))}
                    className={inputCls}
                    placeholder="Nom complet"
                  />
                </Field>
                <Field label="Téléphone" optional>
                  <input
                    value={quickForm.phone}
                    onChange={(e) => setQuickForm((f) => ({ ...f, phone: e.target.value }))}
                    className={inputCls}
                    placeholder="+224 6__ __ __ __"
                  />
                </Field>
                <Button className="h-9" onClick={createQuickTenant} disabled={quickBusy}>
                  <Plus className="size-4" /> Créer
                </Button>
              </div>
            )}
          </section>

          {/* Conditions financières */}
          <section className="space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              Conditions financières
            </p>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Loyer (GNF)" required>
                <input
                  type="number"
                  min="0"
                  value={form.rentAmount}
                  onChange={(e) => set("rentAmount", e.target.value)}
                  className={inputCls}
                  placeholder="Ex. 3 500 000"
                />
              </Field>
              <Field label="Charges locatives (GNF)" optional>
                <input
                  type="number"
                  min="0"
                  value={form.chargesAmount}
                  onChange={(e) => set("chargesAmount", e.target.value)}
                  className={inputCls}
                />
              </Field>
              <Field label="Périodicité" required>
                <select value={form.frequency} onChange={(e) => set("frequency", e.target.value)} className={inputCls}>
                  {Object.entries(FREQUENCIES).map(([v, l]) => (
                    <option key={v} value={v}>{l}</option>
                  ))}
                </select>
              </Field>
              <Field label="Jour d'échéance" required hint="Jour du mois, de 1 à 28">
                <input
                  type="number"
                  min="1"
                  max="28"
                  value={form.dueDay}
                  onChange={(e) => set("dueDay", e.target.value)}
                  className={inputCls}
                />
              </Field>
              <Field label="Dépôt de garantie (GNF)" optional>
                <input
                  type="number"
                  min="0"
                  value={form.deposit}
                  onChange={(e) => set("deposit", e.target.value)}
                  className={inputCls}
                  placeholder="Souvent 1 à 3 mois de loyer"
                />
              </Field>
              <Field label="Avance (GNF)" optional>
                <input
                  type="number"
                  min="0"
                  value={form.advance}
                  onChange={(e) => set("advance", e.target.value)}
                  className={inputCls}
                />
              </Field>
            </div>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={form.chargesIncluded}
                  onChange={(e) => set("chargesIncluded", e.target.checked)}
                  className="accent-[var(--primary)]"
                />
                Charges incluses dans le loyer
              </label>
              <label className="flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={form.renewalTacit}
                  onChange={(e) => set("renewalTacit", e.target.checked)}
                  className="accent-[var(--primary)]"
                />
                Renouvellement tacite
              </label>
            </div>
          </section>

          {/* Durée */}
          <section className="space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              Durée du bail
            </p>
            <div className="flex items-center gap-2">
              {[
                { value: "months", label: "Durée en mois" },
                { value: "date", label: "Date de fin directe" },
              ].map((m) => (
                <button
                  key={m.value}
                  onClick={() => setEndMode(m.value as "months" | "date")}
                  className={cn(
                    "h-7 rounded-md border px-2.5 text-[12px] transition-colors",
                    endMode === m.value
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-secondary"
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Date de début" required>
                <input
                  type="date"
                  value={form.startDate}
                  onChange={(e) => set("startDate", e.target.value)}
                  className={inputCls}
                />
              </Field>
              {endMode === "months" ? (
                <Field
                  label="Durée (mois)"
                  required
                  hint={resolvedEndDate ? `Fin du bail : ${fmtDate(resolvedEndDate)}` : undefined}
                >
                  <input
                    type="number"
                    min="1"
                    value={form.months}
                    onChange={(e) => set("months", e.target.value)}
                    className={inputCls}
                  />
                </Field>
              ) : (
                <Field label="Date de fin" required>
                  <input
                    type="date"
                    value={form.endDate}
                    onChange={(e) => set("endDate", e.target.value)}
                    className={inputCls}
                  />
                </Field>
              )}
            </div>
          </section>

          {/* Clauses */}
          <section className="space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              Clauses et notes
            </p>
            <Field label="Clauses particulières" optional>
              <textarea
                value={form.clauses}
                onChange={(e) => set("clauses", e.target.value)}
                className={`${inputCls} h-20 py-2`}
                placeholder="Préavis, état des lieux, révision du loyer, travaux autorisés…"
              />
            </Field>
            <Field label="Notes internes" optional>
              <textarea
                value={form.notes}
                onChange={(e) => set("notes", e.target.value)}
                className={`${inputCls} h-16 py-2`}
              />
            </Field>
          </section>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={busy}>
            <ShieldCheck className="size-4" />
            {busy ? "Génération de l'échéancier…" : "Créer le bail"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
