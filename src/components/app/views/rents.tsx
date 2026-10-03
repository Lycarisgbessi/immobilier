"use client";

// ————— Loyers et encaissements : échéancier, encaissement (quittance numérotée), paiements reçus —————
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client";
import { useApp } from "@/lib/store";
import type { DueItem, PaymentItem, LeaseItem, InvoiceItem } from "@/lib/types";
import { fmtDate, fmtDateLong, fmtMoney, toInputDate } from "@/lib/format";
import {
  DUE_STATUS, DUE_STATUS_TONE, PAYMENT_METHODS, label,
} from "@/lib/constants";
import {
  KpiCard, PageHeader, SectionCard, Money, Percent, StatusBadge, SkeletonCards, Field, inputCls, ProgressLux,
} from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Banknote, CalendarClock, Receipt, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";

/* ——— Utilitaires ——— */

function isSameMonth(iso: string, ref: Date): boolean {
  const d = new Date(iso);
  return !isNaN(d.getTime()) &&
    d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth();
}

/**
 * GET /api/payments — avec repli sur /api/invoices (quittances) tant que la
 * relation Prisma Payment ↔ Invoice est absente du schéma (bug signalé au
 * worklog 10-a : `include: { invoice }` renvoie 500). Le repli reconstitue les
 * encaissements à partir des quittances de type RECEIPT.
 */
async function fetchPayments(): Promise<PaymentItem[]> {
  try {
    const d = await apiGet<{ payments: PaymentItem[] }>("/api/payments");
    return d.payments;
  } catch {
    const d = await apiGet<{ invoices: InvoiceItem[] }>("/api/invoices");
    return d.invoices
      .filter((i) => i.type === "RECEIPT" && i.status === "PAID")
      .map((i) => ({
        id: i.paymentId ?? i.id,
        leaseId: i.leaseId ?? null,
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
      }));
  }
}

/* ——— Dialog d'encaissement (le cœur du produit) — partagé avec le module Baux ——— */

export function PaymentDialog({
  open,
  onClose,
  due,
  defaultLeaseId,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  /** Échéance encaissée — mode « avec échéance » */
  due?: DueItem | null;
  /** Bail présélectionné — mode « sans échéance » (encaissement libre) */
  defaultLeaseId?: string | null;
  onSaved?: () => void;
}) {
  const qc = useQueryClient();
  const withDue = !!due;

  const { data: leasesData } = useQuery({
    queryKey: ["leases"],
    queryFn: () => apiGet<{ leases: LeaseItem[] }>("/api/leases"),
    enabled: open && !withDue,
  });
  const openLeases = React.useMemo(
    () => (leasesData?.leases ?? []).filter((l) => l.status === "ACTIVE"),
    [leasesData]
  );

  const [form, setForm] = React.useState({
    amount: "", method: "CASH", date: toInputDate(new Date()), reference: "", notes: "", leaseId: "",
  });
  const [busy, setBusy] = React.useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  // Réinitialisation à chaque ouverture / changement d'échéance
  React.useEffect(() => {
    if (!open) return;
    setForm({
      amount: due ? String(Math.max(0, due.amount - due.paidAmount)) : "",
      method: "CASH",
      date: toInputDate(new Date()),
      reference: "",
      notes: "",
      leaseId: defaultLeaseId ?? "",
    });
  }, [open, due, defaultLeaseId]);

  const remaining = due ? Math.max(0, due.amount - due.paidAmount) : 0;

  async function save() {
    const amount = Number(form.amount);
    if (!amount || amount <= 0) {
      toast.error("Saisissez un montant valide.");
      return;
    }
    if (!withDue && !form.leaseId) {
      toast.error("Sélectionnez le bail concerné.");
      return;
    }
    setBusy(true);
    try {
      const res = await apiPost<{ paymentId: string; invoiceId: string; invoiceNumber: string }>(
        "/api/payments",
        {
          dueId: due?.id,
          leaseId: withDue ? undefined : form.leaseId,
          amount,
          method: form.method,
          date: form.date,
          reference: form.reference || undefined,
          notes: form.notes || undefined,
        }
      );
      toast.success(`Quittance ${res.invoiceNumber} émise`, {
        description: `${fmtMoney(amount)} encaissés.`,
      });
      await qc.invalidateQueries({ queryKey: ["dues"] });
      await qc.invalidateQueries({ queryKey: ["payments"] });
      await qc.invalidateQueries({ queryKey: ["dashboard"] });
      await qc.invalidateQueries({ queryKey: ["leases"] });
      await qc.invalidateQueries({ queryKey: ["lease"] });
      await qc.invalidateQueries({ queryKey: ["tenants"] });
      onSaved?.();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur d'encaissement");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>Encaisser un loyer</DialogTitle>
          <DialogDescription>
            Le paiement solde l&apos;échéance et émet une quittance numérotée.
          </DialogDescription>
        </DialogHeader>

        {/* Résumé de l'échéance */}
        {due ? (
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-[10px] border bg-secondary/40 p-4 text-[13px]">
            <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Locataire</p>
            <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Bien</p>
            <p className="font-medium">{due.tenantName ?? "—"}</p>
            <p className="font-medium">{due.propertyName ?? "—"}</p>
            <p className="mt-1 text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Échéance</p>
            <p className="mt-1 text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Reste dû</p>
            <p>{fmtDateLong(due.dueDate)}</p>
            <p className="tnum font-medium text-destructive">
              <Money value={remaining} />
            </p>
          </div>
        ) : (
          <Field label="Bail concerné" required>
            <select
              value={form.leaseId}
              onChange={(e) => {
                const id = e.target.value;
                set("leaseId", id);
                // Préremplit le loyer du bail si le montant est encore vide
                const lease = openLeases.find((l) => l.id === id);
                if (lease && !form.amount) set("amount", String(lease.rentAmount + (lease.chargesAmount || 0)));
              }}
              className={inputCls}
            >
              <option value="">Sélectionner un bail…</option>
              {openLeases.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.tenantName} — {l.propertyName}
                </option>
              ))}
            </select>
          </Field>
        )}

        <div className="grid grid-cols-2 gap-4">
          <Field label="Montant (GNF)" required>
            <input
              type="number"
              min="0"
              value={form.amount}
              onChange={(e) => set("amount", e.target.value)}
              className={inputCls}
              placeholder={due ? String(remaining) : "0"}
            />
          </Field>
          <Field label="Mode de paiement" required>
            <select value={form.method} onChange={(e) => set("method", e.target.value)} className={inputCls}>
              {Object.entries(PAYMENT_METHODS).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="Date" required>
            <input type="date" value={form.date} onChange={(e) => set("date", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Référence" optional hint="N° de chèque, de transaction…">
            <input value={form.reference} onChange={(e) => set("reference", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Notes" optional className="col-span-2">
            <textarea value={form.notes} onChange={(e) => set("notes", e.target.value)} className={`${inputCls} h-16 py-2`} />
          </Field>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={busy}>
            <Banknote className="size-4" /> {busy ? "Encaissement…" : "Encaisser"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ——— Écran principal ——— */

export function RentsView() {
  const createKind = useApp((s) => s.createKind);
  const openCreate = useApp((s) => s.openCreate);

  const [tab, setTab] = React.useState("schedule");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [payDue, setPayDue] = React.useState<DueItem | null>(null);
  const [payOpen, setPayOpen] = React.useState(false);
  const [freeOpen, setFreeOpen] = React.useState(false); // encaissement sans échéance

  const { data: duesData, isLoading: duesLoading } = useQuery({
    queryKey: ["dues"],
    queryFn: () => apiGet<{ dues: DueItem[] }>("/api/dues"),
  });
  const { data: paymentsData, isLoading: payLoading } = useQuery({
    queryKey: ["payments"],
    queryFn: fetchPayments,
  });

  // Intention globale : bouton « Nouveau » → « Un encaissement » (sans échéance)
  React.useEffect(() => {
    if (createKind === "payment") {
      setFreeOpen(true);
      openCreate(null);
    }
  }, [createKind, openCreate]);

  const dues = React.useMemo(() => duesData?.dues ?? [], [duesData]);
  const payments = React.useMemo(() => paymentsData ?? [], [paymentsData]);

  /* KPI */
  const now = new Date();
  const collectedThisMonth = payments.filter((p) => isSameMonth(p.date, now));
  const collectedMonth = collectedThisMonth.reduce((s, p) => s + p.amount, 0);
  const expectedRows = dues.filter(
    (d) => d.status !== "PAID" && isSameMonth(d.dueDate, now)
  );
  const expectedMonth = expectedRows.reduce((s, d) => s + d.amount, 0);
  const lateRows = dues.filter((d) => d.status === "LATE" || d.status === "PARTIAL");
  const lateAmount = lateRows.reduce((s, d) => s + (d.amount - d.paidAmount), 0);
  // Recouvrement 12 mois glissants
  const yearAgo = new Date(now.getFullYear(), now.getMonth() - 11, 1);
  const dues12 = dues.filter((d) => new Date(d.dueDate) >= yearAgo);
  const billed12 = dues12.reduce((s, d) => s + d.amount, 0);
  const collected12 = dues12.reduce((s, d) => s + d.paidAmount, 0);
  const recovery = billed12 > 0 ? collected12 / billed12 : null;

  const kpiLoading = duesLoading || payLoading;

  /* Échéancier */
  const filteredDues = React.useMemo(
    () => (statusFilter ? dues.filter((d) => d.status === statusFilter) : dues),
    [dues, statusFilter]
  );

  function openPay(d: DueItem) {
    setPayDue(d);
    setPayOpen(true);
  }

  const dueColumns: Column<DueItem>[] = [
    {
      key: "dueDate",
      label: "Échéance",
      sortValue: (d) => d.dueDate,
      render: (d) => <span className="tnum">{fmtDate(d.dueDate)}</span>,
    },
    {
      key: "tenantName",
      label: "Locataire",
      sortValue: (d) => d.tenantName ?? "",
      render: (d) => <span className="font-medium">{d.tenantName ?? "—"}</span>,
    },
    {
      key: "propertyName",
      label: "Bien",
      hideBelow: "md",
      sortValue: (d) => d.propertyName ?? "",
      render: (d) => <span className="text-muted-foreground">{d.propertyName ?? "—"}</span>,
    },
    {
      key: "amount",
      label: "Montant dû",
      align: "right",
      sortValue: (d) => d.amount,
      render: (d) => <Money value={d.amount} />,
    },
    {
      key: "paidAmount",
      label: "Encaissé",
      align: "right",
      hideBelow: "sm",
      sortValue: (d) => d.paidAmount,
      render: (d) => <Money value={d.paidAmount} className="text-muted-foreground" />,
    },
    {
      key: "reste",
      label: "Reste",
      align: "right",
      sortValue: (d) => d.amount - d.paidAmount,
      render: (d) => {
        const r = d.amount - d.paidAmount;
        return r > 0 ? (
          <Money value={r} className="font-medium text-destructive" />
        ) : (
          <span className="text-muted-foreground">—</span>
        );
      },
    },
    {
      key: "status",
      label: "Statut",
      align: "center",
      sortValue: (d) => d.status,
      render: (d) => (
        <StatusBadge label={label(DUE_STATUS, d.status)} tone={DUE_STATUS_TONE[d.status] ?? "neutral"} />
      ),
    },
    {
      key: "actions",
      label: "",
      align: "right",
      width: "110px",
      render: (d) =>
        d.amount - d.paidAmount > 0 ? (
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-[12px]"
            onClick={() => openPay(d)}
            aria-label={`Encaisser l'échéance du ${fmtDate(d.dueDate)}`}
          >
            <Banknote className="size-3.5" /> Encaisser
          </Button>
        ) : null,
    },
  ];

  /* Paiements reçus */
  const paymentColumns: Column<PaymentItem>[] = [
    {
      key: "date",
      label: "Date",
      sortValue: (p) => p.date,
      render: (p) => <span className="tnum">{fmtDate(p.date)}</span>,
    },
    {
      key: "tenantName",
      label: "Locataire",
      sortValue: (p) => p.tenantName ?? "",
      render: (p) => <span className="font-medium">{p.tenantName ?? "—"}</span>,
    },
    {
      key: "propertyName",
      label: "Bien",
      hideBelow: "md",
      sortValue: (p) => p.propertyName ?? "",
      render: (p) => <span className="text-muted-foreground">{p.propertyName ?? "—"}</span>,
    },
    {
      key: "method",
      label: "Méthode",
      hideBelow: "sm",
      sortValue: (p) => p.method,
      render: (p) => label(PAYMENT_METHODS, p.method),
    },
    {
      key: "reference",
      label: "Référence",
      hideBelow: "lg",
      render: (p) => <span className="text-muted-foreground">{p.reference ?? "—"}</span>,
    },
    {
      key: "invoiceNumber",
      label: "Quittance",
      sortValue: (p) => p.invoiceNumber ?? "",
      render: (p) => <span className="tnum text-[12.5px]">{p.invoiceNumber ?? "—"}</span>,
    },
    {
      key: "amount",
      label: "Montant",
      align: "right",
      sortValue: (p) => p.amount,
      render: (p) => <Money value={p.amount} />,
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Loyers et encaissements"
        subtitle="Échéanciers, encaissements et quittances"
        actions={
          <Button onClick={() => setFreeOpen(true)}>
            <Banknote className="size-4" /> Encaisser
          </Button>
        }
      />

      {/* KPI */}
      {kpiLoading ? (
        <SkeletonCards count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard
            label="Encaissé ce mois-ci"
            value={<Money value={collectedMonth} short />}
            hint={`${collectedThisMonth.length} encaissement${collectedThisMonth.length > 1 ? "s" : ""}`}
            tone="in"
          />
          <KpiCard
            label="Attendu ce mois-ci"
            value={<Money value={expectedMonth} short />}
            hint={`${expectedRows.length} échéance${expectedRows.length > 1 ? "s" : ""} non soldée${expectedRows.length > 1 ? "s" : ""}`}
          />
          <KpiCard
            label="En retard"
            value={<Money value={lateAmount} short />}
            hint={`${lateRows.length} échéance${lateRows.length > 1 ? "s" : ""} impayée${lateRows.length > 1 ? "s" : ""} ou partielle`}
            tone="out"
          />
          <KpiCard
            label="Taux de recouvrement"
            value={<Percent value={recovery} />}
            hint="Encaissé / dû — 12 mois glissants"
          >
            <ProgressLux
              value={recovery ?? 0}
              tone={recovery == null ? "accent" : recovery >= 0.9 ? "success" : recovery >= 0.7 ? "warning" : "danger"}
              className="mt-3"
            />
          </KpiCard>
        </div>
      )}

      {/* Onglets */}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-9 bg-secondary/70">
          <TabsTrigger value="schedule" className="text-[13px]">
            <CalendarClock className="size-3.5" /> Échéancier
          </TabsTrigger>
          <TabsTrigger value="payments" className="text-[13px]">
            <Receipt className="size-3.5" /> Paiements reçus
          </TabsTrigger>
        </TabsList>

        <TabsContent value="schedule" className="mt-4">
          <SectionCard
            title="Échéancier des loyers"
            subtitle={`${filteredDues.length} échéance${filteredDues.length > 1 ? "s" : ""} affichée${filteredDues.length > 1 ? "s" : ""}`}
            bodyClassName="p-4"
          >
            <div className="flex flex-wrap items-center gap-1.5 pb-3">
              {[
                { value: "", label: "Tous" },
                { value: "UPCOMING", label: "À venir" },
                { value: "PAID", label: "Payé" },
                { value: "PARTIAL", label: "Partiel" },
                { value: "LATE", label: "En retard" },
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
              rows={filteredDues}
              getId={(d) => d.id}
              loading={duesLoading}
              searchable
              searchPlaceholder="Rechercher un locataire, un bien…"
              columns={dueColumns}
              initialSort={{ key: "dueDate", dir: "desc" }}
              pageSize={12}
              emptyIcon={CalendarClock}
              emptyTitle={statusFilter ? "Aucune échéance avec ce statut" : "Aucune échéance"}
              emptyHint="Les échéances sont générées automatiquement à la création d'un bail."
            />
          </SectionCard>
        </TabsContent>

        <TabsContent value="payments" className="mt-4">
          <SectionCard
            title="Paiements reçus"
            subtitle={`${payments.length} encaissement${payments.length > 1 ? "s" : ""} — quittances numérotées`}
            bodyClassName="p-4"
          >
            <DataTable
              rows={payments}
              getId={(p) => p.id}
              loading={payLoading}
              searchable
              searchPlaceholder="Rechercher un locataire, une quittance…"
              columns={paymentColumns}
              initialSort={{ key: "date", dir: "desc" }}
              pageSize={12}
              emptyIcon={Wallet}
              emptyTitle="Aucun paiement enregistré"
              emptyHint="Les encaissements effectués apparaissent ici avec leur quittance."
              emptyAction={
                <Button onClick={() => setFreeOpen(true)}>
                  <Banknote className="size-4" /> Encaisser
                </Button>
              }
            />
          </SectionCard>
        </TabsContent>
      </Tabs>

      {/* Dialogs */}
      <PaymentDialog open={payOpen} due={payDue} onClose={() => setPayOpen(false)} />
      <PaymentDialog open={freeOpen} due={null} onClose={() => setFreeOpen(false)} />
    </div>
  );
}
