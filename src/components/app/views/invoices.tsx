"use client";

// ————— Factures et reçus — liste, création, document A4 imprimable —————
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiPatch } from "@/lib/client";
import type { InvoiceItem, Agency } from "@/lib/types";
import { INVOICE_TYPES, INVOICE_STATUS, INVOICE_STATUS_TONE, label } from "@/lib/constants";
import { fmtDate, fmtDateLong, fmtMoney, toInputDate } from "@/lib/format";
import {
  KpiCard, PageHeader, SectionCard, Money, StatusBadge,
  Field, inputCls, useCanWrite,
} from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { FileText, Plus, Printer, FileOutput } from "lucide-react";
import { cn } from "@/lib/utils";

const CHAMPAGNE = "#b08d57";

/** Charge rebillable payée renvoyée par GET /api/charges?rebillable=1 */
interface RebillableCharge {
  id: string;
  label: string;
  amount: number;
  currency: string;
  date: string;
  propertyName?: string | null;
  /** Déjà portée sur une facture de refacturation (refsJson) — à exclure */
  refactured?: boolean;
}

export function InvoicesView() {
  const canWrite = useCanWrite();
  const qc = useQueryClient();
  const [selected, setSelected] = React.useState<InvoiceItem | null>(null);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [typeFilter, setTypeFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [convertBusyId, setConvertBusyId] = React.useState<string | null>(null);

  /** Conversion d'une proforma en facture définitive (numérotée). */
  async function convertProforma(i: InvoiceItem) {
    setConvertBusyId(i.id);
    try {
      const res = await apiPatch<{ id: string; number: string }>(`/api/invoices/${i.id}`, {
        action: "convert",
      });
      toast.success(`Proforma convertie en ${res.number}`);
      await qc.invalidateQueries({ queryKey: ["invoices"] });
      await qc.invalidateQueries({ queryKey: ["dashboard"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Conversion impossible");
    } finally {
      setConvertBusyId(null);
    }
  }

  const { data, isLoading } = useQuery({
    queryKey: ["invoices"],
    queryFn: () => apiGet<{ invoices: InvoiceItem[] }>("/api/invoices"),
  });
  const { data: bootstrap } = useQuery({
    queryKey: ["bootstrap"],
    queryFn: () => apiGet<{ agency: Agency }>("/api/bootstrap"),
  });

  const invoices = React.useMemo(() => data?.invoices ?? [], [data]);
  const filtered = invoices.filter(
    (i) => (!typeFilter || i.type === typeFilter) && (!statusFilter || i.status === statusFilter)
  );

  // KPI — 12 derniers mois
  const twelveMonthsAgo = React.useMemo(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 12);
    return d;
  }, []);
  const emitted12m = invoices
    .filter((i) => i.status !== "CANCELLED" && new Date(i.date) >= twelveMonthsAgo)
    .reduce((s, i) => s + i.total, 0);
  const receiptsCount = invoices.filter((i) => i.type === "RECEIPT").length;
  const paidCount = invoices.filter((i) => i.status === "PAID").length;
  const pendingCount = invoices.filter((i) => i.status === "ISSUED" || i.status === "PARTIAL").length;

  const columns: Column<InvoiceItem>[] = [
    {
      key: "number",
      label: "Numéro",
      sortValue: (i) => i.number,
      render: (i) => <span className="font-medium">{i.number}</span>,
    },
    {
      key: "type",
      label: "Type",
      sortValue: (i) => i.type,
      render: (i) => <span className="text-[12.5px]">{label(INVOICE_TYPES, i.type)}</span>,
    },
    {
      key: "client",
      label: "Client",
      sortValue: (i) => i.tenantName ?? i.clientName ?? "",
      render: (i) => i.tenantName ?? i.clientName ?? "—",
    },
    {
      key: "property",
      label: "Bien",
      hideBelow: "md",
      sortValue: (i) => i.propertyName ?? "",
      render: (i) => i.propertyName ?? "—",
    },
    {
      key: "date",
      label: "Date",
      sortValue: (i) => i.date,
      render: (i) => fmtDate(i.date),
    },
    {
      key: "period",
      label: "Période",
      hideBelow: "lg",
      sortValue: (i) => i.periodLabel ?? "",
      render: (i) => i.periodLabel ?? "—",
    },
    {
      key: "total",
      label: "Total",
      align: "right",
      sortValue: (i) => i.total,
      render: (i) => <Money value={i.total} />,
    },
    {
      key: "status",
      label: "Statut",
      align: "center",
      sortValue: (i) => i.status,
      render: (i) => (
        <StatusBadge label={label(INVOICE_STATUS, i.status)} tone={INVOICE_STATUS_TONE[i.status] ?? "neutral"} />
      ),
    },
    {
      key: "actions",
      label: "",
      align: "right",
      width: "56px",
      render: (i) =>
        canWrite && i.type === "PROFORMA" && (i.status === "ISSUED" || i.status === "DRAFT") ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-muted-foreground hover:text-foreground"
            disabled={convertBusyId === i.id}
            onClick={(e) => {
              e.stopPropagation();
              convertProforma(i);
            }}
            title="Convertir en facture"
            aria-label={`Convertir la proforma ${i.number} en facture`}
          >
            <FileOutput className="size-3.5" />
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Factures et reçus"
        subtitle="Quittances de loyer, factures, proformas et avoirs — imprimables en PDF"
        actions={
          canWrite ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" /> Nouvelle facture
            </Button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Total émis (12 mois)"
          value={<Money value={emitted12m} short />}
          hint={`${invoices.filter((i) => i.status !== "CANCELLED" && new Date(i.date) >= twelveMonthsAgo).length} document(s)`}
          loading={isLoading}
        />
        <KpiCard
          label="Reçus / quittances"
          value={<span className="tnum">{receiptsCount}</span>}
          hint="Documents de type quittance"
          loading={isLoading}
        />
        <KpiCard
          label="Payées"
          value={<span className="tnum">{paidCount}</span>}
          hint="Documents réglés en totalité"
          tone="in"
          loading={isLoading}
        />
        <KpiCard
          label="En attente"
          value={<span className="tnum">{pendingCount}</span>}
          hint="Émises ou partiellement payées"
          tone="out"
          loading={isLoading}
        />
      </div>

      <SectionCard
        title="Documents"
        subtitle={`${filtered.length} document${filtered.length > 1 ? "s" : ""} — cliquez sur une ligne pour ouvrir le document`}
        bodyClassName="p-4"
      >
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className={`h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-44 text-[12.5px]`}
            aria-label="Filtrer par type"
          >
            <option value="">Tous les types</option>
            {Object.entries(INVOICE_TYPES).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className={`h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-44 text-[12.5px]`}
            aria-label="Filtrer par statut"
          >
            <option value="">Tous les statuts</option>
            {Object.entries(INVOICE_STATUS).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </div>

        <DataTable
          rows={filtered}
          getId={(i) => i.id}
          columns={columns}
          loading={isLoading}
          onRowClick={(i) => setSelected(i)}
          searchable
          searchPlaceholder="Rechercher un numéro, un client…"
          emptyIcon={FileText}
          emptyTitle="Aucun document"
          emptyHint="Les quittances sont générées automatiquement à chaque encaissement."
          emptyAction={
            canWrite ? (
              <Button variant="outline" onClick={() => setCreateOpen(true)}>
                <Plus className="size-4" /> Nouvelle facture
              </Button>
            ) : undefined
          }
          initialSort={{ key: "date", dir: "desc" }}
          pageSize={12}
        />
      </SectionCard>

      <NewInvoiceDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(number) => {
          qc.invalidateQueries({ queryKey: ["invoices"] });
          qc.invalidateQueries({ queryKey: ["dashboard"] });
          toast.success(`Document ${number} créé`);
        }}
      />

      <InvoiceDocumentDialog
        invoice={selected}
        agency={bootstrap?.agency}
        onClose={() => setSelected(null)}
        onStatusChanged={() => {
          qc.invalidateQueries({ queryKey: ["invoices"] });
          qc.invalidateQueries({ queryKey: ["dashboard"] });
        }}
      />
    </div>
  );
}

/* ————————————————————— Création ————————————————————— */

type DraftLine = { label: string; qty: string; unitPrice: string };

const CREATE_TYPES = ["PROFORMA", "CREDIT", "CHARGES"] as const;

function NewInvoiceDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: (number: string) => void;
}) {
  const qc = useQueryClient();
  const [type, setType] = React.useState<string>("PROFORMA");
  // toInputDate : « aujourd'hui » calculé en heure locale (toISOString est en UTC
  // et donne la veille près de minuit sur les fuseaux positifs)
  const [date, setDate] = React.useState(() => toInputDate(new Date()));
  const [clientName, setClientName] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [lines, setLines] = React.useState<DraftLine[]>([{ label: "", qty: "1", unitPrice: "" }]);
  const [chargeIds, setChargeIds] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);

  const isCharges = type === "CHARGES";

  // Charges payées refacturables (le serveur marque celles déjà refacturées via refsJson)
  const { data: rebillData, isLoading: rebillLoading } = useQuery({
    queryKey: ["charges", "rebillable"],
    queryFn: () => apiGet<{ charges: RebillableCharge[] }>("/api/charges?rebillable=1"),
    enabled: open && isCharges,
  });
  const rebillableCharges = React.useMemo(
    () => (rebillData?.charges ?? []).filter((c) => !c.refactured),
    [rebillData]
  );
  const selectedChargesTotal = React.useMemo(
    () => rebillableCharges.filter((c) => chargeIds.has(c.id)).reduce((s, c) => s + c.amount, 0),
    [rebillableCharges, chargeIds]
  );

  const reset = () => {
    setType("PROFORMA");
    setDate(toInputDate(new Date()));
    setClientName("");
    setNotes("");
    setLines([{ label: "", qty: "1", unitPrice: "" }]);
    setChargeIds(new Set());
  };

  // Réinitialisation à CHAQUE ouverture (pas seulement après un succès) :
  // un brouillon annulé ne réapparaît pas à la réouverture.
  React.useEffect(() => {
    if (open) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const toggleCharge = (id: string) =>
    setChargeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const num = (v: string) => {
    const n = Number(v.replace(",", ".").replace(/\s/g, ""));
    return isFinite(n) && n > 0 ? n : 0;
  };
  const lineAmount = (l: DraftLine) => num(l.qty) * num(l.unitPrice);
  const subtotal = lines.reduce((s, l) => s + lineAmount(l), 0);
  const validLines = lines.filter((l) => l.label.trim() && lineAmount(l) > 0);

  const submit = async () => {
    setBusy(true);
    try {
      if (isCharges) {
        // Refacturation : une ligne par charge, client déduit du bail actif côté serveur
        if (chargeIds.size === 0) {
          toast.error("Sélectionnez au moins une charge à refacturer.");
          return;
        }
        const res = await apiPost<{ id: string; number: string }>("/api/invoices", {
          type: "CHARGES",
          chargeIds: Array.from(chargeIds),
          notes: notes.trim() || undefined,
        });
        await qc.invalidateQueries({ queryKey: ["invoices"] });
        await qc.invalidateQueries({ queryKey: ["charges"] });
        reset();
        onOpenChange(false);
        toast.success(`Facture ${res.number} émise`, {
          description: `${chargeIds.size} charge${chargeIds.size > 1 ? "s" : ""} refacturée${chargeIds.size > 1 ? "s" : ""} au locataire.`,
        });
        return;
      }
      if (!validLines.length) {
        toast.error("Renseignez au moins une ligne avec un libellé et un montant.");
        return;
      }
      const res = await apiPost<{ id: string; number: string }>("/api/invoices", {
        type,
        date,
        clientName: clientName.trim() || undefined,
        notes: notes.trim() || undefined,
        lines: validLines.map((l) => ({
          label: l.label.trim(),
          qty: num(l.qty),
          unitPrice: num(l.unitPrice),
          amount: lineAmount(l),
        })),
      });
      reset();
      onOpenChange(false);
      onCreated(res.number);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Création impossible");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) reset();
        onOpenChange(v);
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="font-display text-[22px] font-medium">Nouveau document</DialogTitle>
          <DialogDescription>
            Proforma, avoir ou refacturation de charges — les quittances de loyer sont générées
            automatiquement lors des encaissements.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Type de document" required>
            <select
              value={type}
              onChange={(e) => {
                setType(e.target.value);
                setChargeIds(new Set());
              }}
              className={inputCls}
              aria-label="Type de document"
            >
              {CREATE_TYPES.map((t) => (
                <option key={t} value={t}>{label(INVOICE_TYPES, t)}</option>
              ))}
            </select>
          </Field>
          <Field label="Date" required>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} aria-label="Date du document" />
          </Field>
        </div>

        {isCharges ? (
          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <p className="text-[13px] font-medium">Charges payées à refacturer</p>
              <p className="tnum text-[12.5px] text-muted-foreground">
                Total sélectionné : <span className="font-medium text-foreground">{fmtMoney(selectedChargesTotal)}</span>
              </p>
            </div>
            {rebillLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="lux-skeleton h-11 rounded-md bg-secondary" style={{ opacity: 1 - i * 0.15 }} />
                ))}
              </div>
            ) : rebillableCharges.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-muted-foreground">
                Aucune charge payée refacturable disponible — marquez des charges comme rebillables
                et payées dans le module Charges.
              </p>
            ) : (
              <div
                className="max-h-56 space-y-0.5 overflow-y-auto rounded-[10px] border p-1.5"
                role="group"
                aria-label="Charges refacturables"
              >
                {rebillableCharges.map((c) => (
                  <label
                    key={c.id}
                    className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[12.5px] transition-colors hover:bg-secondary/40"
                  >
                    <Checkbox
                      checked={chargeIds.has(c.id)}
                      onCheckedChange={() => toggleCharge(c.id)}
                      aria-label={`Sélectionner la charge ${c.label}`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{c.label}</span>
                      <span className="block truncate text-[11.5px] text-muted-foreground">
                        {c.propertyName ?? "—"} · {fmtDate(c.date)}
                      </span>
                    </span>
                    <Money value={c.amount} currency={c.currency} className="shrink-0" />
                  </label>
                ))}
              </div>
            )}
            <p className="text-[12px] text-muted-foreground">
              Une ligne par charge sera portée sur la facture ; le client est déduit du bail actif du
              bien concerné.
            </p>
          </div>
        ) : (
          <>
            <Field label="Client (facultatif)">
              <input
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Nom du client ou du locataire"
                className={inputCls}
              />
            </Field>

            <div className="space-y-2">
              <div className="flex items-baseline justify-between">
                <p className="text-[13px] font-medium">Lignes</p>
                <p className="tnum text-[12.5px] text-muted-foreground">
                  Sous-total : <span className="font-medium text-foreground">{fmtMoney(subtotal)}</span>
                </p>
              </div>
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {lines.map((l, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_64px_110px_28px] items-center gap-2">
                    <input
                      value={l.label}
                      onChange={(e) =>
                        setLines((arr) => arr.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))
                      }
                      placeholder="Désignation"
                      className={cn(inputCls, "h-8 text-[12.5px]")}
                      aria-label={`Libellé ligne ${idx + 1}`}
                    />
                    <input
                      value={l.qty}
                      onChange={(e) =>
                        setLines((arr) => arr.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x)))
                      }
                      inputMode="decimal"
                      placeholder="Qté"
                      className={cn(inputCls, "h-8 px-2 text-center text-[12.5px]")}
                      aria-label={`Quantité ligne ${idx + 1}`}
                    />
                    <input
                      value={l.unitPrice}
                      onChange={(e) =>
                        setLines((arr) => arr.map((x, i) => (i === idx ? { ...x, unitPrice: e.target.value } : x)))
                      }
                      inputMode="decimal"
                      placeholder="Prix unitaire"
                      className={cn(inputCls, "h-8 text-right text-[12.5px]")}
                      aria-label={`Prix unitaire ligne ${idx + 1}`}
                    />
                    <button
                      onClick={() => setLines((arr) => (arr.length > 1 ? arr.filter((_, i) => i !== idx) : arr))}
                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive"
                      aria-label={`Supprimer ligne ${idx + 1}`}
                      type="button"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLines((arr) => [...arr, { label: "", qty: "1", unitPrice: "" }])}
              >
                <Plus className="size-3.5" /> Ajouter une ligne
              </Button>
            </div>
          </>
        )}

        <Field label="Notes (facultatif)">
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder="Mention portée sur le document…"
            className={cn(inputCls, "h-auto py-2")}
          />
        </Field>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Annuler
          </Button>
          <Button onClick={submit} disabled={busy || (isCharges && chargeIds.size === 0)}>
            {busy ? "Création…" : isCharges ? "Émettre la facture de charges" : "Créer le document"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ————————————————————— Document A4 ————————————————————— */

function InvoiceDocumentDialog({
  invoice,
  agency,
  onClose,
  onStatusChanged,
}: {
  invoice: InvoiceItem | null;
  agency?: Agency;
  onClose: () => void;
  onStatusChanged: () => void;
}) {
  const canWrite = useCanWrite();
  const [busy, setBusy] = React.useState(false);

  const setStatus = async (status: string) => {
    if (!invoice) return;
    setBusy(true);
    try {
      await apiPatch(`/api/invoices/${invoice.id}`, { status });
      onStatusChanged();
      toast.success(
        status === "PAID"
          ? "Document marqué comme payé"
          : status === "CANCELLED"
            ? "Document annulé"
            : "Statut mis à jour"
      );
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Mise à jour impossible");
    } finally {
      setBusy(false);
    }
  };

  const docTitle =
    invoice?.type === "RECEIPT"
      ? "QUITTANCE DE LOYER"
      : invoice?.type === "PROFORMA"
        ? "FACTURE PROFORMA"
        : invoice?.type === "CREDIT"
          ? "AVOIR"
          : invoice?.type === "CHARGES"
            ? "REFACTURATION DE CHARGES"
            : "FACTURE";

  const canMarkPaid = !!invoice && ["DRAFT", "ISSUED", "PARTIAL"].includes(invoice.status);
  const canCancel = !!invoice && invoice.status !== "CANCELLED";

  return (
    <Dialog open={!!invoice} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        className="max-h-[92vh] overflow-y-auto p-0 sm:max-w-[820px] print:static! print:max-h-none! print:translate-x-0! print:translate-y-0! print:transform-none! print:overflow-visible! print:border-0! print:bg-transparent! print:p-0! print:shadow-none!"
      >
        {invoice && (
          <div className="p-4 sm:p-6">
            <DialogTitle className="sr-only">
              Document {invoice.number} — {invoice.type === "RECEIPT" ? "quittance" : "facture"}
            </DialogTitle>
            <InvoiceDocument invoice={invoice} agency={agency} docTitle={docTitle} />

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {canWrite && canMarkPaid && (
                  <Button size="sm" disabled={busy} onClick={() => setStatus("PAID")}>
                    Marquer payée
                  </Button>
                )}
                {canWrite && canCancel && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setStatus("CANCELLED")}>
                    Annuler le document
                  </Button>
                )}
              </div>
              <Button size="sm" variant="outline" onClick={() => window.print()}>
                <Printer className="size-4" /> Imprimer / Enregistrer en PDF
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function InvoiceDocument({
  invoice,
  agency,
  docTitle,
}: {
  invoice: InvoiceItem;
  agency?: Agency;
  docTitle: string;
}) {
  return (
    <div className="print-area mx-auto w-full max-w-[210mm] bg-white px-6 py-8 text-neutral-900 shadow-sm sm:px-10 sm:py-10">
      {/* En-tête agence / titre */}
      <div className="flex flex-wrap items-start justify-between gap-6 border-b-2 pb-6" style={{ borderColor: CHAMPAGNE }}>
        <div className="flex min-w-[220px] items-start gap-3">
          <div
            className="flex size-12 shrink-0 items-center justify-center rounded-[8px] font-display text-[19px] font-semibold text-white"
            style={{ backgroundColor: CHAMPAGNE }}
            aria-hidden
          >
            {agency?.monogram ?? "D"}
          </div>
          <div>
            <p className="font-display text-[21px] font-medium leading-tight">{agency?.name ?? "Agence"}</p>
            {agency?.address && <p className="mt-0.5 text-[12px] leading-snug text-neutral-500">{agency.address}</p>}
            <p className="text-[12px] leading-snug text-neutral-500">
              {[agency?.phone, agency?.email].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>
        <div className="ml-auto text-right">
          <p className="font-display text-[25px] font-medium leading-none tracking-wide">{docTitle}</p>
          <p className="mt-2 text-[13.5px] font-semibold">{invoice.number}</p>
          <p className="text-[12px] text-neutral-500">Conakry, le {fmtDateLong(invoice.date)}</p>
        </div>
      </div>

      {/* Client / bien */}
      <div className="mt-7 grid grid-cols-1 gap-6 sm:grid-cols-2">
        <div className="rounded-[8px] border border-neutral-200 p-4">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-neutral-400">Client</p>
          <p className="mt-1.5 text-[14.5px] font-medium">{invoice.tenantName ?? invoice.clientName ?? "—"}</p>
          {invoice.clientInfo && <p className="mt-0.5 text-[12px] leading-snug text-neutral-500">{invoice.clientInfo}</p>}
        </div>
        <div className="rounded-[8px] border border-neutral-200 p-4">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-neutral-400">Bien et période</p>
          <p className="mt-1.5 text-[14.5px] font-medium">{invoice.propertyName ?? "—"}</p>
          {invoice.periodLabel && (
            <p className="mt-0.5 text-[12px] text-neutral-500">Période : {invoice.periodLabel}</p>
          )}
        </div>
      </div>

      {/* Lignes */}
      <table className="mt-7 w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-neutral-300 text-left text-[10.5px] uppercase tracking-[0.1em] text-neutral-400">
            <th className="py-2 pr-2 font-semibold">Désignation</th>
            <th className="py-2 px-2 text-center font-semibold">Qté</th>
            <th className="py-2 px-2 text-right font-semibold">Prix unitaire</th>
            <th className="py-2 pl-2 text-right font-semibold">Montant</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.length === 0 ? (
            <tr>
              <td colSpan={4} className="py-4 text-center text-neutral-400">Aucune ligne</td>
            </tr>
          ) : (
            invoice.lines.map((l, i) => (
              <tr key={i} className="border-b border-neutral-100">
                <td className="py-2.5 pr-2">{l.label || "—"}</td>
                <td className="tnum py-2.5 px-2 text-center text-neutral-600">{l.qty ?? 1}</td>
                <td className="tnum py-2.5 px-2 text-right text-neutral-600">
                  {l.unitPrice != null ? fmtMoney(l.unitPrice, invoice.currency) : "—"}
                </td>
                <td className="tnum py-2.5 pl-2 text-right font-medium">{fmtMoney(l.amount, invoice.currency)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      {/* Totaux */}
      <div className="mt-5 flex justify-end">
        <div className="w-full max-w-[300px] space-y-1.5 text-[13px]">
          <div className="flex items-baseline justify-between">
            <span className="text-neutral-500">Sous-total</span>
            <span className="tnum">{fmtMoney(invoice.subtotal, invoice.currency)}</span>
          </div>
          {invoice.taxes.map((t, i) => (
            <div key={i} className="flex items-baseline justify-between">
              <span className="text-neutral-500">
                {t.name} · {t.rate} %
              </span>
              <span className="tnum">{fmtMoney(t.amount, invoice.currency)}</span>
            </div>
          ))}
          <div
            className="mt-2.5 flex items-center justify-between border-y-2 px-2.5 py-2.5 font-semibold"
            style={{ borderColor: CHAMPAGNE }}
          >
            <span className="text-[12px] uppercase tracking-[0.1em]">Total</span>
            <span className="tnum text-[16px]">{fmtMoney(invoice.total, invoice.currency)}</span>
          </div>
        </div>
      </div>

      {/* Notes et mentions */}
      {invoice.notes && (
        <p className="mt-7 text-[12px] leading-relaxed text-neutral-500">
          <span className="font-medium text-neutral-700">Note :</span> {invoice.notes}
        </p>
      )}
      <div className="mt-9 border-t border-neutral-200 pt-3 text-center text-[10.5px] leading-relaxed text-neutral-400">
        {agency?.legalMentions || "Document généré par Domaine — gestion immobilière."}
        {agency?.name ? ` · ${agency.name}` : ""}
        {agency?.phone ? ` · ${agency.phone}` : ""}
      </div>
    </div>
  );
}
