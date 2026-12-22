"use client";

// ————— Ventes et plus-value — liste, fiche de détail, résultat global —————
import * as React from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiPatch, apiDelete } from "@/lib/client";
import { useApp } from "@/lib/store";
import type { SaleItem, SaleDetail } from "@/lib/types";
import {
  ACCOUNT_TYPES, SALE_STATUS, SALE_STATUS_TONE, SALE_PAYMENT_MODES, COST_CATEGORIES, label,
} from "@/lib/constants";
import { fmtDate, fmtMoneyShort, fmtPct, toInputDate } from "@/lib/format";
import {
  EmptyState, Field, inputCls, KpiCard, Money, PageHeader, SectionCard, StatusBadge, useCanWrite,
} from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Banknote, CalendarClock, Plus, RotateCcw, Tag, Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";

const CHAMPAGNE = "#b08d57";

type StatusFilter = "" | "LISTED" | "SOLD" | "CANCELLED";

/* ——— Échéancier d'encaissement — GET/POST /api/sales/{id}/installments ——— */

interface SaleInstallmentItem {
  id: string;
  dueDate: string;
  amount: number;
  label: string | null;
  status: "PLANNED" | "PAID";
  paidAt: string | null;
  txId?: string | null;
}

interface InstallmentsData {
  installments: SaleInstallmentItem[];
  totals: { planned: number; paid: number; remaining: number };
  sale: { id: string; salePrice: number; paymentMode: string; propertyName: string };
}

interface AccountRow {
  id: string;
  name: string;
  type: string;
  balance: number;
}

/** Invalide l'échéancier ouvert et ce qui en dépend (trésorerie, dashboard, agenda). */
async function invalidateSchedule(qc: QueryClient, saleId: string) {
  await Promise.all(
    [
      ["installments", saleId],
      ["sale"],
      ["tx"],
      ["dashboard"],
      ["accounts"],
      ["agenda"],
    ].map((key) => qc.invalidateQueries({ queryKey: key }))
  );
}

export function SalesView() {
  const canWrite = useCanWrite();
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>("");
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [installmentsSale, setInstallmentsSale] = React.useState<SaleItem | null>(null);
  // Focus demandé par la palette de commandes (hit « vente ») : ouvre la fiche
  const slotSaleId = useApp((s) => s.saleId);

  const { data, isLoading } = useQuery({
    queryKey: ["sales"],
    queryFn: () => apiGet<{ sales: SaleItem[] }>("/api/sales"),
  });

  React.useEffect(() => {
    if (slotSaleId) {
      setSelectedId(slotSaleId);
      // Slot consommé : permet de rouvrir la même vente via la palette
      // (un store Zustand à valeur identique ne re-déclenche pas l'effet)
      useApp.setState({ saleId: null });
    }
  }, [slotSaleId]);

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
    {
      key: "schedule",
      label: "Échéancier",
      align: "center",
      render: (s) =>
        s.status === "SOLD" ? (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 rounded-sm px-2.5 text-[11.5px]"
            onClick={(e) => {
              e.stopPropagation();
              setInstallmentsSale(s);
            }}
            title="Voir et gérer l'échéancier d'encaissement"
            aria-label={`Échéancier de la vente — ${s.propertyName}`}
          >
            <CalendarClock className="size-3.5" />
            Échéancier
          </Button>
        ) : null,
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
            className={`h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-44 text-[12.5px]`}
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
      <SaleInstallmentsDialog sale={installmentsSale} onClose={() => setInstallmentsSale(null)} />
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
    if (
      raw === "Charges d'exploitation payées" ||
      raw === "Charges d'exploitation cumulées" ||
      raw === "Autres sorties de trésorerie" ||
      raw === "Prix de vente" ||
      raw === "Frais de vente"
    ) {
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
        d'acquisition, travaux et charges d'exploitation payées). Les loyers encaissés pendant la
        détention sont présentés séparément puis intégrés au résultat global.
        {d.notes ? ` ${d.notes}` : ""}
      </p>
    </div>
  );
}

/* ————————————————————— Échéancier d'encaissement ————————————————————— */

function SaleInstallmentsDialog({
  sale,
  onClose,
}: {
  sale: SaleItem | null;
  onClose: () => void;
}) {
  const canWrite = useCanWrite();
  const qc = useQueryClient();
  const saleId = sale?.id ?? null;

  const [payRow, setPayRow] = React.useState<SaleInstallmentItem | null>(null);
  const [unpayRow, setUnpayRow] = React.useState<SaleInstallmentItem | null>(null);
  const [deleteRow, setDeleteRow] = React.useState<SaleInstallmentItem | null>(null);
  const [addOpen, setAddOpen] = React.useState(false);

  const { data, isLoading, isError } = useQuery({
    queryKey: ["installments", saleId],
    queryFn: () => apiGet<InstallmentsData>(`/api/sales/${saleId}/installments`),
    enabled: !!saleId,
  });

  const installments = data?.installments ?? [];

  async function unpay(it: SaleInstallmentItem) {
    if (!saleId) return;
    try {
      await apiPatch(`/api/installments/${it.id}`, { action: "unpay" });
      toast.success("Encaissement annulé");
      setUnpayRow(null);
      await invalidateSchedule(qc, saleId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    }
  }

  async function remove(it: SaleInstallmentItem) {
    if (!saleId) return;
    try {
      await apiDelete(`/api/installments/${it.id}`);
      toast.success("Échéance supprimée");
      setDeleteRow(null);
      await invalidateSchedule(qc, saleId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    }
  }

  return (
    <>
      <Dialog open={!!sale} onOpenChange={(v) => !v && onClose()}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="font-display text-[22px] font-medium leading-tight">
              Échéancier — {sale?.propertyName}
            </DialogTitle>
            <DialogDescription className="flex flex-wrap items-center gap-2">
              <span>Vente à {sale?.buyerName ?? "—"}</span>
              {data && (
                <StatusBadge
                  label={label(SALE_PAYMENT_MODES, data.sale.paymentMode)}
                  tone="accent"
                />
              )}
            </DialogDescription>
          </DialogHeader>

          {isLoading && (
            <div className="space-y-3 py-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="lux-skeleton h-10 rounded-md bg-secondary"
                  style={{ opacity: 1 - i * 0.1 }}
                />
              ))}
            </div>
          )}

          {isError && (
            <p className="py-4 text-center text-[13.5px] text-destructive">
              Impossible de charger l'échéancier de cette vente.
            </p>
          )}

          {data && (
            <div className="space-y-4">
              {/* Totaux */}
              <div className="grid grid-cols-3 gap-2.5">
                <TotalBox heading="Planifié" value={data.totals.planned} />
                <TotalBox heading="Encaissé" value={data.totals.paid} tone="in" />
                <TotalBox heading="Restant" value={data.totals.remaining} tone="accent" />
              </div>

              {canWrite && (
                <div className="flex justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-[12.5px]"
                    onClick={() => setAddOpen(true)}
                  >
                    <Plus className="size-3.5" /> Ajouter une échéance
                  </Button>
                </div>
              )}

              {installments.length === 0 ? (
                canWrite && saleId ? (
                  <GenerateForm saleId={saleId} />
                ) : (
                  <EmptyState
                    icon={CalendarClock}
                    title="Aucune échéance planifiée"
                    hint="Aucune mensualité n'a été planifiée pour cette vente."
                  />
                )
              ) : (
                <div className="max-h-72 overflow-auto rounded-[10px] border">
                  <table className="w-full min-w-[480px] text-[13px]">
                    <thead className="sticky top-0 z-10">
                      <tr className="border-b bg-secondary/70 text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground backdrop-blur">
                        <th className="px-3.5 py-2.5 text-left">Date</th>
                        <th className="px-3.5 py-2.5 text-left">Libellé</th>
                        <th className="px-3.5 py-2.5 text-right">Montant</th>
                        <th className="px-3.5 py-2.5 text-center">Statut</th>
                        {canWrite && <th className="px-3.5 py-2.5 text-right">Actions</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y bg-background">
                      {installments.map((it, idx) => (
                        <tr key={it.id}>
                          <td className="tnum whitespace-nowrap px-3.5 py-2.5">{fmtDate(it.dueDate)}</td>
                          <td className="px-3.5 py-2.5">
                            {it.label ?? (
                              <span className="text-muted-foreground">Mensualité {idx + 1}</span>
                            )}
                            {it.status === "PAID" && it.paidAt && (
                              <span className="block text-[11.5px] text-muted-foreground">
                                Encaissé le {fmtDate(it.paidAt)}
                              </span>
                            )}
                          </td>
                          <td className="tnum px-3.5 py-2.5 text-right">
                            <Money value={it.amount} />
                          </td>
                          <td className="px-3.5 py-2.5 text-center">
                            <StatusBadge
                              label={it.status === "PAID" ? "Encaissée" : "Planifiée"}
                              tone={it.status === "PAID" ? "success" : "neutral"}
                            />
                          </td>
                          {canWrite && (
                            <td className="px-3.5 py-2.5">
                              <div className="flex justify-end gap-1.5">
                                {it.status === "PLANNED" ? (
                                  <>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="h-6 gap-1 rounded-sm px-2 text-[11px]"
                                      onClick={() => setPayRow(it)}
                                      title="Encaisser cette mensualité"
                                    >
                                      <Banknote className="size-3" /> Encaisser
                                    </Button>
                                    <button
                                      onClick={() => setDeleteRow(it)}
                                      title="Supprimer l'échéance"
                                      aria-label={`Supprimer l'échéance du ${fmtDate(it.dueDate)}`}
                                      className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                                    >
                                      <Trash2 className="size-3.5" />
                                    </button>
                                  </>
                                ) : (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-6 gap-1 rounded-sm px-2 text-[11px]"
                                    onClick={() => setUnpayRow(it)}
                                    title="Annuler l'encaissement de cette mensualité"
                                  >
                                    <RotateCcw className="size-3" /> Annuler l'encaissement
                                  </Button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Encaissement d'une mensualité */}
      <PayDialog installment={payRow} saleId={saleId} onClose={() => setPayRow(null)} />

      {/* Ajout d'une échéance isolée */}
      <AddInstallmentDialog open={addOpen} saleId={saleId} onClose={() => setAddOpen(false)} />

      {/* Annulation d'encaissement */}
      <ConfirmDialog
        open={!!unpayRow}
        title="Annuler cet encaissement ?"
        description={
          unpayRow
            ? `La mensualité du ${fmtDate(unpayRow.dueDate)} redeviendra planifiée et la transaction associée sera supprimée de la trésorerie.`
            : ""
        }
        confirmLabel="Annuler l'encaissement"
        onConfirm={() => unpayRow && unpay(unpayRow)}
        onClose={() => setUnpayRow(null)}
      />

      {/* Suppression d'une échéance planifiée */}
      <ConfirmDialog
        open={!!deleteRow}
        destructive
        title="Supprimer cette échéance ?"
        description={
          deleteRow
            ? `L'échéance du ${fmtDate(deleteRow.dueDate)} (${fmtMoneyShort(deleteRow.amount)}) sera définitivement supprimée.`
            : ""
        }
        confirmLabel="Supprimer"
        onConfirm={() => deleteRow && remove(deleteRow)}
        onClose={() => setDeleteRow(null)}
      />
    </>
  );
}

/* ——— Totaux du haut de dialog ——— */

function TotalBox({
  heading,
  value,
  tone,
}: {
  heading: string;
  value: number;
  tone?: "in" | "accent";
}) {
  return (
    <div className="rounded-[10px] border bg-secondary/40 px-3 py-2.5">
      <p className="text-[11px] font-medium uppercase tracking-[0.07em] text-muted-foreground">
        {heading}
      </p>
      <p
        className={cn(
          "mt-1 font-display text-[18px] font-medium leading-tight tnum",
          tone === "in" && "money-in",
          tone === "accent" && "text-primary"
        )}
      >
        <Money value={value} short />
      </p>
    </div>
  );
}

/* ——— Génération automatique (formulaire affiché quand il n'y a aucune échéance) ——— */

function GenerateForm({ saleId }: { saleId: string }) {
  const qc = useQueryClient();
  const [mode, setMode] = React.useState<"count" | "amount">("count");
  const [count, setCount] = React.useState("12");
  const [monthlyAmount, setMonthlyAmount] = React.useState("");
  const [startDate, setStartDate] = React.useState(toInputDate(new Date()));
  const [busy, setBusy] = React.useState(false);

  async function generate() {
    const body: {
      mode: "generate";
      count?: number;
      monthlyAmount?: number;
      startDate?: string;
    } = { mode: "generate", ...(startDate ? { startDate } : {}) };
    if (mode === "count") {
      const n = Number(count);
      if (!Number.isInteger(n) || n < 1 || n > 120) {
        toast.error("Nombre de mensualités invalide (1–120).");
        return;
      }
      body.count = n;
    } else {
      const a = Number(monthlyAmount.replace(/\s/g, ""));
      if (!Number.isFinite(a) || a <= 0) {
        toast.error("Indiquez le montant d'une mensualité.");
        return;
      }
      body.monthlyAmount = a;
    }
    setBusy(true);
    try {
      const res = await apiPost<{ created: number; total: number }>(
        `/api/sales/${saleId}/installments`,
        body
      );
      toast.success(
        `Échéancier créé — ${res.created} mensualité${res.created > 1 ? "s" : ""}`
      );
      await invalidateSchedule(qc, saleId);
    } catch (e) {
      // 409 « Le prix de vente est déjà entièrement planifié. » affiché tel quel
      toast.error(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  const segCls = (active: boolean) =>
    cn(
      "flex-1 px-3 py-1.5 text-[12.5px] transition-colors",
      active ? "bg-secondary font-medium text-foreground" : "text-muted-foreground hover:text-foreground"
    );

  return (
    <div className="space-y-3.5 rounded-[10px] border bg-secondary/40 px-4 py-4">
      <div>
        <p className="text-[13.5px] font-medium">Générer l'échéancier d'encaissement</p>
        <p className="mt-0.5 text-[12px] text-muted-foreground">
          Découpage du solde restant du prix de vente en mensualités égales, à partir de la date de
          départ (une mensualité par mois).
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Field label="Découpage">
          <div
            className="flex overflow-hidden rounded-md border"
            role="group"
            aria-label="Mode de découpage de l'échéancier"
          >
            <button type="button" onClick={() => setMode("count")} aria-pressed={mode === "count"} className={segCls(mode === "count")}>
              Nombre de mensualités
            </button>
            <button type="button" onClick={() => setMode("amount")} aria-pressed={mode === "amount"} className={segCls(mode === "amount")}>
              Mensualité de
            </button>
          </div>
        </Field>
        {mode === "count" ? (
          <Field label="Nombre de mensualités" hint="Entre 1 et 120">
            <input
              type="number"
              min="1"
              max="120"
              value={count}
              onChange={(e) => setCount(e.target.value)}
              className={inputCls}
            />
          </Field>
        ) : (
          <Field label="Mensualité de (GNF)">
            <input
              type="number"
              min="0"
              value={monthlyAmount}
              onChange={(e) => setMonthlyAmount(e.target.value)}
              className={inputCls}
              placeholder="Ex. 25000000"
            />
          </Field>
        )}
        <Field label="Date de départ" hint="Première mensualité">
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className={inputCls}
          />
        </Field>
        <div className="flex items-end">
          <Button onClick={generate} disabled={busy} className="w-full sm:w-auto">
            <CalendarClock className="size-4" /> Générer l'échéancier
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ——— Encaissement d'une mensualité ——— */

function PayDialog({
  installment,
  saleId,
  onClose,
}: {
  installment: SaleInstallmentItem | null;
  saleId: string | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [date, setDate] = React.useState(toInputDate(new Date()));
  const [accountId, setAccountId] = React.useState("");
  const [reference, setReference] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (installment) {
      setDate(toInputDate(new Date()));
      setAccountId("");
      setReference("");
    }
  }, [installment]);

  // Comptes de trésorerie (réservé au personnel — dialog ouvert uniquement si canWrite)
  const { data: accountsData } = useQuery({
    queryKey: ["accounts"],
    queryFn: () => apiGet<{ accounts: AccountRow[] }>("/api/accounts"),
    enabled: !!installment,
    retry: false,
  });
  const accounts = accountsData?.accounts ?? [];

  async function save() {
    if (!installment || !saleId) return;
    setBusy(true);
    try {
      await apiPatch(`/api/installments/${installment.id}`, {
        action: "pay",
        date: date || undefined,
        accountId: accountId || undefined,
        reference: reference.trim() || undefined,
      });
      toast.success("Mensualité encaissée");
      await invalidateSchedule(qc, saleId);
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!installment} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Encaisser la mensualité</DialogTitle>
          <DialogDescription>
            {installment && (
              <>
                Échéance du {fmtDate(installment.dueDate)} — <Money value={installment.amount} />
                {installment.label ? ` · ${installment.label}` : ""}
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Date d'encaissement">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="Compte" optional hint="Le solde du compte sera crédité">
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className={inputCls}
            >
              <option value="">— Aucun —</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {label(ACCOUNT_TYPES, a.type)} · {fmtMoneyShort(a.balance)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Référence" optional className="col-span-2">
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              className={inputCls}
              placeholder="N° de reçu, virement…"
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Retour</Button>
          <Button onClick={save} disabled={busy}>
            <Banknote className="size-4" /> Encaisser
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ——— Ajout d'une échéance isolée ——— */

function AddInstallmentDialog({
  open,
  saleId,
  onClose,
}: {
  open: boolean;
  saleId: string | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [dueDate, setDueDate] = React.useState(toInputDate(new Date()));
  const [amount, setAmount] = React.useState("");
  const [labelText, setLabelText] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setDueDate(toInputDate(new Date()));
      setAmount("");
      setLabelText("");
    }
  }, [open]);

  async function save() {
    if (!saleId) return;
    const a = Number(amount.replace(/\s/g, ""));
    if (!Number.isFinite(a) || a <= 0) {
      toast.error("Indiquez le montant de l'échéance.");
      return;
    }
    if (!dueDate) {
      toast.error("Indiquez la date d'échéance.");
      return;
    }
    setBusy(true);
    try {
      await apiPost(`/api/sales/${saleId}/installments`, {
        mode: "manual",
        dueDate,
        amount: a,
        label: labelText.trim() || undefined,
      });
      toast.success("Échéance ajoutée");
      await invalidateSchedule(qc, saleId);
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Ajouter une échéance</DialogTitle>
          <DialogDescription>
            Échéance isolée, en complément ou en dehors d'un plan de mensualités.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Date d'échéance" required>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="Montant (GNF)" required>
            <input
              type="number"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className={inputCls}
              placeholder="Ex. 25000000"
            />
          </Field>
          <Field label="Libellé" optional className="col-span-2">
            <input
              value={labelText}
              onChange={(e) => setLabelText(e.target.value)}
              className={inputCls}
              placeholder="Ex. Acompte signature"
              maxLength={120}
            />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={busy}>Ajouter</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ——— Confirmation générique (annulation d'encaissement, suppression) ——— */

function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  destructive,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(v) => !v && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Retour</AlertDialogCancel>
          <AlertDialogAction
            className={
              destructive
                ? "bg-destructive text-destructive-foreground hover:bg-destructive/90"
                : undefined
            }
            onClick={onConfirm}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
