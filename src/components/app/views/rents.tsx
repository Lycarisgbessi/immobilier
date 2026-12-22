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
  KpiCard, PageHeader, SectionCard, Money, Percent, StatusBadge, SkeletonCards, Field, inputCls, ProgressLux, useCanWrite,
} from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Banknote, CalendarClock, Receipt, Wallet, BellRing, ListChecks, Download } from "lucide-react";
import { toCsv, downloadCsv } from "@/lib/csv";
import { cn } from "@/lib/utils";
import { ReminderPrintDialog } from "./doc-templates";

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

  const { data: accountsData } = useQuery({
    queryKey: ["accounts"],
    queryFn: () => apiGet<{ accounts: { id: string; name: string; type: string }[] }>("/api/accounts"),
    enabled: open,
  });
  const accounts = accountsData?.accounts ?? [];
  // Compte par défaut selon le mode de paiement (caisse, mobile money, banque)
  const accountForMethod = (method: string): string => {
    const wantType = method === "CASH" ? "CASH" : method === "MOBILE_MONEY" ? "MOBILE_MONEY" : "BANK";
    return accounts.find((a) => a.type === wantType)?.id ?? "";
  };

  const [form, setForm] = React.useState({
    amount: "", method: "CASH", date: toInputDate(new Date()), reference: "", notes: "", leaseId: "", accountId: "",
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
      accountId: "",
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
          accountId: form.accountId || undefined,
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
      await qc.invalidateQueries({ queryKey: ["accounts"] });
      await qc.invalidateQueries({ queryKey: ["tx"] });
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
            <select
              value={form.method}
              onChange={(e) => {
                set("method", e.target.value);
                // Aligne le compte par défaut sur le mode (espèces → caisse, etc.)
                set("accountId", accountForMethod(e.target.value));
              }}
              className={inputCls}
            >
              {Object.entries(PAYMENT_METHODS).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="Compte" optional hint="Alimente le solde de la caisse / banque / mobile money">
            <select value={form.accountId} onChange={(e) => set("accountId", e.target.value)} className={inputCls}>
              <option value="">Sans suivi de compte…</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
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

/* ——— Encaissement groupé : une seule quittance, imputation oldest-first ——— */

function BatchPaymentDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: duesData, isLoading } = useQuery({
    queryKey: ["dues"],
    queryFn: () => apiGet<{ dues: DueItem[] }>("/api/dues"),
    enabled: open,
  });
  const { data: accountsData } = useQuery({
    queryKey: ["accounts"],
    queryFn: () => apiGet<{ accounts: { id: string; name: string; type: string }[] }>("/api/accounts"),
    enabled: open,
  });
  const accounts = accountsData?.accounts ?? [];
  // Compte par défaut selon le mode de paiement (même logique que PaymentDialog)
  const accountForMethod = (method: string): string => {
    const wantType = method === "CASH" ? "CASH" : method === "MOBILE_MONEY" ? "MOBILE_MONEY" : "BANK";
    return accounts.find((a) => a.type === wantType)?.id ?? "";
  };

  // Échéances non soldées (toutes périodes) : reste dû > 0
  const unpaid = React.useMemo(
    () =>
      (duesData?.dues ?? [])
        .filter((d) => d.status !== "PAID" && d.amount - d.paidAmount > 0)
        .sort(
          (a, b) =>
            a.dueDate.localeCompare(b.dueDate) || (a.tenantName ?? "").localeCompare(b.tenantName ?? "")
        ),
    [duesData]
  );

  // Regroupement par locataire pour une sélection segmentée
  const groups = React.useMemo(() => {
    const map = new Map<string, DueItem[]>();
    for (const d of unpaid) {
      const key = d.tenantName ?? "Locataire inconnu";
      const arr = map.get(key);
      if (arr) arr.push(d);
      else map.set(key, [d]);
    }
    return Array.from(map.entries());
  }, [unpaid]);

  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [form, setForm] = React.useState({
    amount: "", method: "CASH", date: toInputDate(new Date()), reference: "", accountId: "",
  });
  const [busy, setBusy] = React.useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const resteOf = (d: DueItem) => Math.max(0, d.amount - d.paidAmount);
  const selectedTotal = React.useMemo(
    () => unpaid.filter((d) => selected.has(d.id)).reduce((s, d) => s + resteOf(d), 0),
    [unpaid, selected]
  );

  // Réinitialisation à chaque ouverture
  React.useEffect(() => {
    if (!open) return;
    setSelected(new Set());
    setForm({
      amount: "", method: "CASH", date: toInputDate(new Date()), reference: "", accountId: "",
    });
  }, [open]);

  /** Applique une nouvelle sélection et préremplit le montant au total. */
  const applySelection = (next: Set<string>) => {
    setSelected(next);
    const total = unpaid.filter((d) => next.has(d.id)).reduce((s, d) => s + resteOf(d), 0);
    setForm((f) => ({ ...f, amount: total > 0 ? String(total) : "" }));
  };

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    applySelection(next);
  };

  const toggleGroup = (items: DueItem[]) => {
    const allSelected = items.every((d) => selected.has(d.id));
    const next = new Set(selected);
    for (const d of items) {
      if (allSelected) next.delete(d.id);
      else next.add(d.id);
    }
    applySelection(next);
  };

  async function save() {
    const amount = Number(form.amount);
    if (selected.size === 0) {
      toast.error("Sélectionnez au moins une échéance.");
      return;
    }
    if (!amount || amount <= 0) {
      toast.error("Saisissez un montant valide.");
      return;
    }
    setBusy(true);
    try {
      const res = await apiPost<{
        invoiceId: string;
        invoiceNumber: string;
        allocations: { dueId: string; amount: number; status: string }[];
      }>("/api/payments", {
        dueIds: Array.from(selected),
        amount,
        method: form.method,
        date: form.date,
        reference: form.reference || undefined,
        accountId: form.accountId || undefined,
      });
      const n = res.allocations?.length ?? selected.size;
      toast.success(
        `Quittance ${res.invoiceNumber} émise — ${n} échéance${n > 1 ? "s" : ""} imputée${n > 1 ? "s" : ""}`,
        { description: `${fmtMoney(amount)} encaissés, imputés aux échéances les plus anciennes d'abord.` }
      );
      await qc.invalidateQueries({ queryKey: ["dues"] });
      await qc.invalidateQueries({ queryKey: ["payments"] });
      await qc.invalidateQueries({ queryKey: ["dashboard"] });
      await qc.invalidateQueries({ queryKey: ["leases"] });
      await qc.invalidateQueries({ queryKey: ["tenants"] });
      await qc.invalidateQueries({ queryKey: ["accounts"] });
      await qc.invalidateQueries({ queryKey: ["tx"] });
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur d'encaissement groupé");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>Encaissement groupé</DialogTitle>
          <DialogDescription>
            Un seul encaissement, une seule quittance — le montant est imputé aux échéances les plus
            anciennes d&apos;abord.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="lux-skeleton h-11 rounded-md bg-secondary" style={{ opacity: 1 - i * 0.12 }} />
            ))}
          </div>
        ) : unpaid.length === 0 ? (
          <p className="py-6 text-center text-[13.5px] text-muted-foreground">
            Aucune échéance impayée — tout est à jour.
          </p>
        ) : (
          <>
            {/* Sélection des échéances, segmentée par locataire */}
            <div
              className="max-h-72 overflow-y-auto rounded-[10px] border"
              role="group"
              aria-label="Échéances impayées"
            >
              {groups.map(([tenant, items]) => {
                const groupSelected = items.filter((d) => selected.has(d.id)).length;
                const groupTotal = items.reduce((s, d) => s + resteOf(d), 0);
                return (
                  <div key={tenant}>
                    <label className="flex items-center gap-2.5 border-b bg-secondary/60 px-3 py-2 text-[12.5px] font-medium">
                      <Checkbox
                        checked={groupSelected === items.length ? true : groupSelected > 0 ? "indeterminate" : false}
                        onCheckedChange={() => toggleGroup(items)}
                        aria-label={`Sélectionner toutes les échéances de ${tenant}`}
                      />
                      <span className="flex-1 truncate">{tenant}</span>
                      <span className="tnum shrink-0 text-[12px] text-muted-foreground">
                        {items.length} échéance{items.length > 1 ? "s" : ""} · <Money value={groupTotal} short />
                      </span>
                    </label>
                    {items.map((d) => (
                      <label
                        key={d.id}
                        className="flex items-center gap-2.5 border-b px-3 py-2 text-[12.5px] transition-colors last:border-0 hover:bg-secondary/40"
                      >
                        <Checkbox
                          checked={selected.has(d.id)}
                          onCheckedChange={() => toggle(d.id)}
                          aria-label={`Sélectionner l'échéance du ${fmtDate(d.dueDate)}`}
                        />
                        <span className="tnum w-[86px] shrink-0 text-muted-foreground">{fmtDate(d.dueDate)}</span>
                        <span className="hidden flex-1 truncate text-muted-foreground sm:block">
                          {d.propertyName ?? "—"}
                        </span>
                        <span className="ml-auto shrink-0">
                          <Money value={resteOf(d)} className="font-medium" />
                        </span>
                      </label>
                    ))}
                  </div>
                );
              })}
            </div>

            {/* Récapitulatif de sélection */}
            <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-[10px] border bg-secondary/40 px-4 py-2.5 text-[13px]">
              <span>
                <span className="tnum font-medium">{selected.size}</span> échéance{selected.size > 1 ? "s" : ""}{' '}sélectionnée{selected.size > 1 ? "s" : ""}
              </span>
              <span className="tnum">
                Total sélectionné : <span className="font-medium"><Money value={selectedTotal} /></span>
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <Field
                label="Montant encaissé (GNF)"
                required
                hint="Prérempli au total, modifiable — l'excédent devient une avance"
              >
                <input
                  type="number"
                  min="0"
                  value={form.amount}
                  onChange={(e) => set("amount", e.target.value)}
                  className={inputCls}
                />
              </Field>
              <Field label="Mode de paiement" required>
                <select
                  value={form.method}
                  onChange={(e) => {
                    set("method", e.target.value);
                    set("accountId", accountForMethod(e.target.value));
                  }}
                  className={inputCls}
                >
                  {Object.entries(PAYMENT_METHODS).map(([v, l]) => (
                    <option key={v} value={v}>{l}</option>
                  ))}
                </select>
              </Field>
              <Field label="Compte" optional hint="Alimente le solde du compte">
                <select value={form.accountId} onChange={(e) => set("accountId", e.target.value)} className={inputCls}>
                  <option value="">Sans suivi de compte…</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Date" required>
                <input type="date" value={form.date} onChange={(e) => set("date", e.target.value)} className={inputCls} />
              </Field>
              <Field label="Référence" optional hint="N° de chèque, de transaction…" className="col-span-2">
                <input value={form.reference} onChange={(e) => set("reference", e.target.value)} className={inputCls} />
              </Field>
            </div>
          </>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={busy || selected.size === 0}>
            <Banknote className="size-4" /> {busy ? "Encaissement…" : "Encaisser la sélection"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ——— Écran principal ——— */

export function RentsView() {
  const canWrite = useCanWrite();
  const createKind = useApp((s) => s.createKind);
  const openCreate = useApp((s) => s.openCreate);

  const [tab, setTab] = React.useState("schedule");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [payDue, setPayDue] = React.useState<DueItem | null>(null);
  const [payOpen, setPayOpen] = React.useState(false);
  const [freeOpen, setFreeOpen] = React.useState(false); // encaissement sans échéance
  const [batchOpen, setBatchOpen] = React.useState(false); // encaissement groupé
  const [reminder, setReminder] = React.useState<{ leaseId: string; tenantName: string; propertyName: string | null } | null>(null);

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

  /* Slot de navigation dueId : ouvrir l'encaissement d'une échéance précise depuis
   * le shell / la palette de commandes. Accès défensif au champ tant que le merge
   * du store n'est pas appliqué (slot ajouté par le chantier parallèle 14-D). */
  const dueId = useApp((s) => (s as { dueId?: string | null }).dueId ?? null);
  const consumeDueId = React.useCallback(() => {
    useApp.setState({ dueId: null } as unknown as Partial<ReturnType<typeof useApp.getState>>);
  }, []);
  const dueIdConsumedRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!dueId) {
      dueIdConsumedRef.current = null;
      return;
    }
    // Garde StrictMode : ne pas traiter deux fois le même slot
    if (dueIdConsumedRef.current === dueId) return;
    const d = dues.find((x) => x.id === dueId);
    if (!d) {
      // Liste chargée et échéance introuvable : on consomme le slot sans ouvrir
      if (duesData !== undefined) {
        dueIdConsumedRef.current = dueId;
        consumeDueId();
      }
      return;
    }
    dueIdConsumedRef.current = dueId;
    setPayDue(d);
    setPayOpen(true);
    consumeDueId();
  }, [dueId, dues, duesData, consumeDueId]);

  // Échéances impayées du bail ciblé par la relance (toutes périodes)
  const reminderDues = React.useMemo(
    () =>
      reminder
        ? dues
            .filter((x) => x.leaseId === reminder.leaseId && x.amount - x.paidAmount > 0)
            .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        : [],
    [dues, reminder]
  );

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

  /* Export CSV de l'échéancier affiché (filtre statut appliqué) — echeancier-AAAAAMJJ.csv */
  function exportDuesCsv() {
    if (filteredDues.length === 0) {
      toast.info("Aucune échéance à exporter.");
      return;
    }
    const csv = toCsv(
      ["Date d'échéance", "Locataire", "Bien", "Montant", "Encaissé", "Statut"],
      filteredDues.map((d) => [
        toInputDate(d.dueDate),
        d.tenantName ?? "",
        d.propertyName ?? "",
        d.amount,
        d.paidAmount,
        label(DUE_STATUS, d.status),
      ])
    );
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    downloadCsv(`echeancier-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.csv`, csv);
    toast.success("Export CSV téléchargé");
  }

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
      width: "196px",
      render: (d) => {
        if (!canWrite) return null;
        if (d.amount - d.paidAmount <= 0) return null;
        const remindable = d.status === "LATE" || d.status === "PARTIAL";
        return (
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {remindable && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-[12px]"
                onClick={() =>
                  setReminder({
                    leaseId: d.leaseId,
                    tenantName: d.tenantName ?? "Locataire",
                    propertyName: d.propertyName ?? null,
                  })
                }
                aria-label={`Lettre de relance pour l'échéance du ${fmtDate(d.dueDate)}`}
                title="Lettre de relance imprimable"
              >
                <BellRing className="size-3.5" /> Relance
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[12px]"
              onClick={() => openPay(d)}
              aria-label={`Encaisser l'échéance du ${fmtDate(d.dueDate)}`}
            >
              <Banknote className="size-3.5" /> Encaisser
            </Button>
          </div>
        );
      },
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
          <>
            <Button variant="outline" onClick={exportDuesCsv}>
              <Download className="size-4" /> Exporter CSV
            </Button>
            {canWrite && (
              <>
                <Button variant="outline" onClick={() => setBatchOpen(true)}>
                  <ListChecks className="size-4" /> Encaissement groupé
                </Button>
                <Button onClick={() => setFreeOpen(true)}>
                  <Banknote className="size-4" /> Encaisser
                </Button>
              </>
            )}
          </>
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
                canWrite ? (
                  <Button onClick={() => setFreeOpen(true)}>
                    <Banknote className="size-4" /> Encaisser
                  </Button>
                ) : undefined
              }
            />
          </SectionCard>
        </TabsContent>
      </Tabs>

      {/* Dialogs */}
      <PaymentDialog open={payOpen} due={payDue} onClose={() => setPayOpen(false)} />
      <PaymentDialog open={freeOpen} due={null} onClose={() => setFreeOpen(false)} />
      <BatchPaymentDialog open={batchOpen} onClose={() => setBatchOpen(false)} />
      <ReminderPrintDialog
        open={!!reminder}
        onClose={() => setReminder(null)}
        tenantName={reminder?.tenantName ?? ""}
        propertyName={reminder?.propertyName ?? null}
        dues={reminderDues}
      />
    </div>
  );
}
