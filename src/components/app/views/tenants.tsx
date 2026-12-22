"use client";

// ————— Locataires : portefeuille clients, fiche détaillée (baux, échéances, paiements), création / modification —————
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiPatch, apiDelete } from "@/lib/client";
import { toCsv, downloadCsv, parseCsv } from "@/lib/csv";
import { useApp } from "@/lib/store";
import type { TenantItem, LeaseItem, DueItem, PaymentItem } from "@/lib/types";
import { fmtDate } from "@/lib/format";
import {
  TENANT_TYPES, LEASE_STATUS, LEASE_STATUS_TONE, DUE_STATUS, DUE_STATUS_TONE, PAYMENT_METHODS, label,
} from "@/lib/constants";
import {
  PageHeader, SectionCard, Money, StatusBadge, ProgressLux, Field, inputCls, SkeletonRows, useCanWrite,
} from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Users, User, Building2, Pencil, Trash2, Plus, ShieldCheck, FileSignature, CalendarClock, Receipt, Download, Upload, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface TenantDetail {
  tenant: TenantItem;
  leases: LeaseItem[];
  dues: DueItem[];
  payments: PaymentItem[];
}

/* ——— Écran principal ——— */

export function TenantsView() {
  const canWrite = useCanWrite();
  const tenantId = useApp((s) => s.tenantId); // arrivée depuis la palette de commandes
  const createKind = useApp((s) => s.createKind);
  const openCreate = useApp((s) => s.openCreate);
  const setView = useApp((s) => s.setView);

  const [detailId, setDetailId] = React.useState<string | null>(tenantId);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["tenants"],
    queryFn: () => apiGet<{ tenants: TenantItem[] }>("/api/tenants"),
  });
  const tenants = data?.tenants ?? [];

  // Export CSV du portefeuille locataires — visible pour tous, même OWNER en lecture
  function exportCsv() {
    if (tenants.length === 0) {
      toast.info("Aucun locataire à exporter.");
      return;
    }
    const csv = toCsv(
      TENANT_CSV_HEADERS,
      tenants.map((t) => [
        t.name,
        label(TENANT_TYPES, t.type),
        t.email ?? "",
        t.phone ?? "",
        t.idNumber ?? "",
        t.profession ?? "",
        t.employer ?? "",
        t.guarantor ?? "",
        t.address ?? "",
        t.notes ?? "",
      ])
    );
    downloadCsv(`locataires-${ymdStamp()}.csv`, csv);
    toast.success(`Export CSV téléchargé — ${tenants.length} locataire${tenants.length > 1 ? "s" : ""}`);
  }

  // Intention globale : « Nouveau » → « Un locataire »
  React.useEffect(() => {
    if (createKind === "tenant") {
      setCreateOpen(true);
      openCreate(null);
    }
  }, [createKind, openCreate]);

  // Navigation depuis la recherche globale (setView avec tenantId)
  React.useEffect(() => {
    if (tenantId) setDetailId(tenantId);
  }, [tenantId]);

  const columns: Column<TenantItem>[] = [
    {
      key: "name",
      label: "Locataire",
      sortValue: (t) => t.name,
      render: (t) => (
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary">
            {t.type === "COMPANY" ? (
              <Building2 className="size-4 text-muted-foreground" />
            ) : (
              <User className="size-4 text-muted-foreground" />
            )}
          </span>
          <span>
            <span className="block font-medium leading-tight">{t.name}</span>
            <span className="block text-[11.5px] text-muted-foreground">{label(TENANT_TYPES, t.type)}</span>
          </span>
        </div>
      ),
    },
    {
      key: "contact",
      label: "Coordonnées",
      hideBelow: "md",
      sortValue: (t) => t.phone ?? t.email ?? "",
      render: (t) => (
        <span>
          <span className="tnum block text-[12.5px] leading-tight">{t.phone ?? "—"}</span>
          <span className="block text-[12px] text-muted-foreground">{t.email ?? ""}</span>
        </span>
      ),
    },
    {
      key: "activeLeases",
      label: "Baux actifs",
      align: "center",
      sortValue: (t) => t.activeLeases ?? 0,
      render: (t) => <span className="tnum">{t.activeLeases ?? 0}</span>,
    },
    {
      key: "totalPaid",
      label: "Total versé",
      align: "right",
      sortValue: (t) => t.totalPaid ?? 0,
      render: (t) => <Money value={t.totalPaid} short />,
    },
    {
      key: "lateCount",
      label: "Retards",
      align: "center",
      sortValue: (t) => t.lateCount ?? 0,
      render: (t) =>
        (t.lateCount ?? 0) > 0 ? (
          <span className="tnum font-medium text-destructive">{t.lateCount}</span>
        ) : (
          <span className="tnum text-muted-foreground">0</span>
        ),
    },
    {
      key: "risk",
      label: "Risque",
      align: "right",
      width: "130px",
      sortValue: (t) => t.riskScore ?? 0,
      render: (t) => {
        const r = t.riskScore ?? 0;
        return (
          <div className="flex items-center justify-end gap-2">
            <ProgressLux
              value={r / 100}
              tone={r < 25 ? "success" : r < 60 ? "warning" : "danger"}
              className="w-14"
            />
            <span className="tnum w-6 text-right text-[12px] text-muted-foreground">{r}</span>
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Locataires"
        subtitle={`${tenants.length} locataire${tenants.length > 1 ? "s" : ""} — personnes physiques et entreprises`}
        actions={
          <>
            <Button variant="outline" onClick={exportCsv} aria-label="Exporter les locataires en CSV">
              <Download className="size-4" /> Exporter CSV
            </Button>
            {canWrite && (
              <Button variant="outline" onClick={() => setImportOpen(true)} aria-label="Importer des locataires depuis un CSV">
                <Upload className="size-4" /> Importer CSV
              </Button>
            )}
            {canWrite && (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="size-4" /> Nouveau locataire
              </Button>
            )}
          </>
        }
      />

      <SectionCard bodyClassName="p-4">
        <DataTable
          rows={tenants}
          getId={(t) => t.id}
          loading={isLoading}
          onRowClick={(t) => setDetailId(t.id)}
          searchable
          searchPlaceholder="Rechercher un locataire…"
          columns={columns}
          initialSort={{ key: "name", dir: "asc" }}
          pageSize={10}
          emptyIcon={Users}
          emptyTitle="Aucun locataire"
          emptyHint="Créez votre premier locataire — le nom suffit pour démarrer."
          emptyAction={
            canWrite ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="size-4" /> Nouveau locataire
              </Button>
            ) : undefined
          }
        />
      </SectionCard>

      <TenantDetailDialog
        tenantId={detailId}
        onClose={() => {
          setDetailId(null);
          if (tenantId) setView("tenants", { tenantId: null });
        }}
      />
      <TenantDialog open={createOpen} onClose={() => setCreateOpen(false)} />
      {canWrite && <TenantCsvImportDialog open={importOpen} onOpenChange={setImportOpen} />}
    </div>
  );
}

/* ——— Dialog de détail (fiche locataire) ——— */

function TenantDetailDialog({
  tenantId,
  onClose,
}: {
  tenantId: string | null;
  onClose: () => void;
}) {
  const canWrite = useCanWrite();
  const qc = useQueryClient();
  const [editOpen, setEditOpen] = React.useState(false);

  const open = !!tenantId;
  const { data, isLoading } = useQuery({
    queryKey: ["tenant", tenantId],
    queryFn: () => apiGet<TenantDetail>(`/api/tenants/${tenantId}`),
    enabled: open,
  });

  const t = data?.tenant;
  const risk = t?.riskScore ?? 0;

  async function remove() {
    if (!t) return;
    if (!window.confirm(`Supprimer définitivement le locataire « ${t.name} » ?`)) return;
    try {
      await apiDelete(`/api/tenants/${t.id}`);
      toast.success("Locataire supprimé");
      onClose();
      await qc.invalidateQueries({ queryKey: ["tenants"] });
    } catch (e) {
      // 409 : le locataire a des baux enregistrés
      toast.error(e instanceof Error ? e.message : "Erreur de suppression");
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="font-display text-[24px] font-medium">
            {t?.name ?? "Locataire"}
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-2">
            <StatusBadge label={label(TENANT_TYPES, t?.type)} tone={t?.type === "COMPANY" ? "accent" : "neutral"} />
            {t?.phone && <span className="tnum text-[12.5px]">{t.phone}</span>}
            {t?.email && <span className="text-[12.5px] text-muted-foreground">{t.email}</span>}
          </DialogDescription>
        </DialogHeader>

        {isLoading || !t ? (
          <SkeletonRows rows={6} />
        ) : (
          <div className="space-y-5">
            {/* Synthèse */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-[10px] border bg-secondary/40 p-3">
                <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Baux actifs</p>
                <p className="tnum mt-1 font-display text-[22px] font-medium">{t.activeLeases ?? 0}</p>
              </div>
              <div className="rounded-[10px] border bg-secondary/40 p-3">
                <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Total versé</p>
                <p className="mt-1 font-display text-[22px] font-medium tnum">
                  <Money value={t.totalPaid} short />
                </p>
              </div>
              <div className="rounded-[10px] border bg-secondary/40 p-3">
                <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Retards</p>
                <p
                  className={cn(
                    "tnum mt-1 font-display text-[22px] font-medium",
                    (t.lateCount ?? 0) > 0 && "text-destructive"
                  )}
                >
                  {t.lateCount ?? 0}
                </p>
              </div>
              <div className="rounded-[10px] border bg-secondary/40 p-3">
                <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Score de risque</p>
                <p className="mt-1 font-display text-[22px] font-medium tnum">{risk}</p>
                <ProgressLux
                  value={risk / 100}
                  tone={risk < 25 ? "success" : risk < 60 ? "warning" : "danger"}
                  className="mt-2"
                />
              </div>
            </div>

            {/* Identité */}
            <section className="rounded-[10px] border p-4">
              <h3 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                Identité et contacts
              </h3>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-[13px] sm:grid-cols-2">
                <IdentityRow label="Téléphone" value={t.phone} />
                <IdentityRow label="E-mail" value={t.email} />
                <IdentityRow label="Pièce d'identité" value={t.idNumber} />
                <IdentityRow label="Profession" value={t.profession} />
                <IdentityRow label="Employeur" value={t.employer} />
                <IdentityRow label="Garant" value={t.guarantor} />
                <IdentityRow label="Adresse" value={t.address} className="sm:col-span-2" />
                <IdentityRow label="Notes" value={t.notes} className="sm:col-span-2" />
              </dl>
            </section>

            {/* Baux */}
            <section className="rounded-[10px] border">
              <header className="flex items-center gap-2 border-b px-4 py-2.5">
                <FileSignature className="size-3.5 text-muted-foreground" />
                <h3 className="text-[13px] font-medium">
                  Baux <span className="text-muted-foreground">({data.leases.length})</span>
                </h3>
              </header>
              <div className="max-h-48 overflow-y-auto p-2">
                {data.leases.length === 0 ? (
                  <p className="px-2 py-3 text-[13px] text-muted-foreground">Aucun bail enregistré.</p>
                ) : (
                  data.leases.map((l) => (
                    <div
                      key={l.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md px-2 py-2 text-[13px] transition-colors hover:bg-secondary/50"
                    >
                      <div>
                        <p className="font-medium leading-tight">{l.propertyName}</p>
                        <p className="tnum text-[11.5px] text-muted-foreground">
                          {fmtDate(l.startDate)} → {fmtDate(l.endDate)} · échéance le {l.dueDay}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <Money value={l.rentAmount} short className="text-[12.5px] text-muted-foreground" />
                        <StatusBadge
                          label={label(LEASE_STATUS, l.status)}
                          tone={LEASE_STATUS_TONE[l.status] ?? "neutral"}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* Échéances */}
            <section className="rounded-[10px] border">
              <header className="flex items-center gap-2 border-b px-4 py-2.5">
                <CalendarClock className="size-3.5 text-muted-foreground" />
                <h3 className="text-[13px] font-medium">
                  Échéances <span className="text-muted-foreground">({data.dues.length})</span>
                </h3>
              </header>
              <div className="max-h-56 overflow-y-auto">
                {data.dues.length === 0 ? (
                  <p className="px-4 py-3 text-[13px] text-muted-foreground">Aucune échéance.</p>
                ) : (
                  <table className="w-full border-collapse text-[12.5px]">
                    <thead className="sticky top-0 z-10">
                      <tr className="border-b bg-secondary/70">
                        <th className="px-4 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Échéance</th>
                        <th className="hidden px-4 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground sm:table-cell">Bien</th>
                        <th className="px-4 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Montant</th>
                        <th className="hidden px-4 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground sm:table-cell">Encaissé</th>
                        <th className="px-4 py-2 text-center text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Statut</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.dues.slice(0, 24).map((d) => (
                        <tr key={d.id} className="border-b last:border-0">
                          <td className="tnum px-4 py-2">{fmtDate(d.dueDate)}</td>
                          <td className="hidden px-4 py-2 text-muted-foreground sm:table-cell">{d.propertyName ?? "—"}</td>
                          <td className="px-4 py-2 text-right"><Money value={d.amount} /></td>
                          <td className="hidden px-4 py-2 text-right sm:table-cell"><Money value={d.paidAmount} className="text-muted-foreground" /></td>
                          <td className="px-4 py-2 text-center">
                            <StatusBadge label={label(DUE_STATUS, d.status)} tone={DUE_STATUS_TONE[d.status] ?? "neutral"} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {data.dues.length > 24 && (
                  <p className="px-4 py-2 text-[12px] text-muted-foreground">
                    + {data.dues.length - 24} échéance{data.dues.length - 24 > 1 ? "s" : ""} antérieure{data.dues.length - 24 > 1 ? "s" : ""}
                  </p>
                )}
              </div>
            </section>

            {/* Paiements */}
            <section className="rounded-[10px] border">
              <header className="flex items-center gap-2 border-b px-4 py-2.5">
                <Receipt className="size-3.5 text-muted-foreground" />
                <h3 className="text-[13px] font-medium">
                  Historique des paiements{" "}
                  <span className="text-muted-foreground">({data.payments.length})</span>
                </h3>
              </header>
              <div className="max-h-44 overflow-y-auto p-2">
                {data.payments.length === 0 ? (
                  <p className="px-2 py-3 text-[13px] text-muted-foreground">Aucun paiement enregistré.</p>
                ) : (
                  data.payments.map((p) => (
                    <div
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md px-2 py-1.5 text-[13px] transition-colors hover:bg-secondary/50"
                    >
                      <div className="flex items-center gap-3">
                        <span className="tnum w-20 text-[12.5px] text-muted-foreground">{fmtDate(p.date)}</span>
                        <span>{p.propertyName ?? "—"}</span>
                        <span className="hidden text-[12px] text-muted-foreground sm:inline">
                          {label(PAYMENT_METHODS, p.method)}
                        </span>
                      </div>
                      <Money value={p.amount} />
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        )}

        <DialogFooter className="sm:justify-between">
          {canWrite && (
          <Button
            variant="outline"
            onClick={remove}
            disabled={!t}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="size-4" /> Supprimer
          </Button>
          )}
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={onClose}>Fermer</Button>
            <Button onClick={() => setEditOpen(true)} disabled={!t || !canWrite}>
              <Pencil className="size-4" /> Modifier
            </Button>
          </div>
        </DialogFooter>

        <TenantDialog
          open={editOpen}
          tenant={t ?? undefined}
          onClose={() => setEditOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function IdentityRow({
  label: rowLabel,
  value,
  className,
}: {
  label: string;
  value?: string | null;
  className?: string;
}) {
  return (
    <div className={className}>
      <dt className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">{rowLabel}</dt>
      <dd className="mt-0.5">{value || "—"}</dd>
    </div>
  );
}

/* ——— Dialog de création / modification ——— */

function TenantDialog({
  open,
  onClose,
  tenant,
}: {
  open: boolean;
  onClose: () => void;
  tenant?: TenantItem; // présent → mode modification
}) {
  const qc = useQueryClient();
  const editing = !!tenant;
  const [busy, setBusy] = React.useState(false);
  const [form, setForm] = React.useState({
    name: "", type: "INDIVIDUAL", email: "", phone: "", idNumber: "",
    profession: "", employer: "", guarantor: "", address: "", notes: "",
  });
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  React.useEffect(() => {
    if (!open) return;
    setForm({
      name: tenant?.name ?? "",
      type: tenant?.type ?? "INDIVIDUAL",
      email: tenant?.email ?? "",
      phone: tenant?.phone ?? "",
      idNumber: tenant?.idNumber ?? "",
      profession: tenant?.profession ?? "",
      employer: tenant?.employer ?? "",
      guarantor: tenant?.guarantor ?? "",
      address: tenant?.address ?? "",
      notes: tenant?.notes ?? "",
    });
  }, [open, tenant]);

  async function save() {
    if (!form.name.trim()) {
      toast.error("Le nom est requis.");
      return;
    }
    setBusy(true);
    try {
      if (editing && tenant) {
        await apiPatch(`/api/tenants/${tenant.id}`, form);
        toast.success("Locataire mis à jour");
        await qc.invalidateQueries({ queryKey: ["tenants"] });
        await qc.invalidateQueries({ queryKey: ["tenant", tenant.id] });
      } else {
        await apiPost("/api/tenants", form);
        toast.success("Locataire créé");
        await qc.invalidateQueries({ queryKey: ["tenants"] });
      }
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur d'enregistrement");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{editing ? "Modifier le locataire" : "Nouveau locataire"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Mettez à jour la fiche — les baux existants ne sont pas affectés."
              : "Le nom suffit ; les autres champs peuvent être complétés plus tard."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-4">
          <Field label="Nom" required className="col-span-2">
            <input
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              className={inputCls}
              placeholder="Ex. Aissata Barry ou Cellcom Guinée SA"
            />
          </Field>
          <Field label="Type">
            <select value={form.type} onChange={(e) => set("type", e.target.value)} className={inputCls}>
              {Object.entries(TENANT_TYPES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="Téléphone">
            <input
              value={form.phone}
              onChange={(e) => set("phone", e.target.value)}
              className={inputCls}
              placeholder="+224 6__ __ __ __"
            />
          </Field>
          <Field label="E-mail" optional>
            <input
              type="email"
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="N° pièce d'identité" optional>
            <input value={form.idNumber} onChange={(e) => set("idNumber", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Profession" optional>
            <input value={form.profession} onChange={(e) => set("profession", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Employeur" optional>
            <input value={form.employer} onChange={(e) => set("employer", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Garant" optional className="col-span-2">
            <input
              value={form.guarantor}
              onChange={(e) => set("guarantor", e.target.value)}
              className={inputCls}
              placeholder="Nom et coordonnées du garant"
            />
          </Field>
          <Field label="Adresse" optional className="col-span-2">
            <input value={form.address} onChange={(e) => set("address", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Notes" optional className="col-span-2">
            <textarea value={form.notes} onChange={(e) => set("notes", e.target.value)} className={`${inputCls} h-16 py-2`} />
          </Field>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={busy}>
            <ShieldCheck className="size-4" />
            {busy ? "Enregistrement…" : editing ? "Enregistrer" : "Créer le locataire"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ——— CSV : en-têtes, alias d'import (sans accents/casse) et dialog d'import ——— */

const TENANT_CSV_HEADERS = [
  "Nom", "Type", "Email", "Téléphone", "N° pièce d'identité", "Profession",
  "Employeur", "Garant", "Adresse", "Notes",
];

const TENANT_ALIASES = {
  name: ["nom", "name", "libelle"],
  type: ["type", "typelocataire", "categorie"],
  email: ["email", "mail", "courriel", "adresseemail"],
  phone: ["telephone", "phone", "tel", "portable", "mobile", "contact"],
  idNumber: ["npieceidentite", "npiece", "numeropieceidentite", "numeropiece", "pieceidentite", "idnumber", "cni"],
  profession: ["profession", "metier", "fonction"],
  employer: ["employeur", "employer"],
  guarantor: ["garant", "caution"],
  address: ["adresse", "address"],
  notes: ["notes", "note", "commentaire", "observations", "remarques"],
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

interface TenantImportRow {
  line: number;
  name: string;
  typeLabel: string;
  contact: string;
  errors: string[];
  payload: {
    name: string; type: string; email?: string; phone?: string; idNumber?: string;
    profession?: string; employer?: string; guarantor?: string; address?: string; notes?: string;
  } | null;
}

function validateTenantRow(row: Record<string, string>, line: number): TenantImportRow {
  const errors: string[] = [];
  const get = (key: keyof typeof TENANT_ALIASES) => pick(row, TENANT_ALIASES[key]);

  const name = get("name");
  if (!name) errors.push("Nom requis");

  const type = resolveEnum(get("type"), TENANT_TYPES, "INDIVIDUAL");
  const phone = get("phone");
  const email = get("email");

  return {
    line,
    name,
    typeLabel: label(TENANT_TYPES, type),
    contact: phone || email || "—",
    errors,
    payload: errors.length
      ? null
      : {
          name,
          type,
          email: email || undefined,
          phone: phone || undefined,
          idNumber: get("idNumber") || undefined,
          profession: get("profession") || undefined,
          employer: get("employer") || undefined,
          guarantor: get("guarantor") || undefined,
          address: get("address") || undefined,
          notes: get("notes") || undefined,
        },
  };
}

function TenantCsvImportDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const qc = useQueryClient();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = React.useState("");
  const [rows, setRows] = React.useState<TenantImportRow[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState({ done: 0, total: 0 });

  React.useEffect(() => {
    if (!open) {
      setRows(null);
      setFileName("");
      setProgress({ done: 0, total: 0 });
      if (fileRef.current) fileRef.current.value = "";
    }
  }, [open]);

  function downloadTemplate() {
    const csv = toCsv(TENANT_CSV_HEADERS, [
      ["Aissata Barry", "INDIVIDUAL", "aissata@exemple.gn", "+224 622 11 22 33", "C-123456", "Commerçante", "Sotiba SA", "Mamadou Barry", "Ratoma, Conakry", "Bonne payeuse"],
      ["Cellcom Guinée SA", "COMPANY", "contact@cellcom.gn", "+224 655 00 00 00", "", "", "", "", "Kaloum, Conakry", ""],
    ]);
    downloadCsv("modele-locataires.csv", csv);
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
        setRows(parsed.map((data, i) => validateTenantRow(data, i + 2)));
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
    let ok = 0;
    let fail = 0;
    for (const r of valid) {
      if (!r.payload) continue;
      try {
        await apiPost<{ id: string }>("/api/tenants", cleanBody(r.payload));
        ok++;
      } catch (e) {
        fail++;
        toast.error(`Ligne ${r.line} — ${e instanceof Error ? e.message : "échec de l'import"}`);
      }
      setProgress((p) => ({ ...p, done: p.done + 1 }));
    }
    setBusy(false);
    await qc.invalidateQueries({ queryKey: ["tenants"] });
    if (fail === 0) toast.success(`${ok} locataire${ok > 1 ? "s" : ""} importé${ok > 1 ? "s" : ""}`);
    else toast.info(`Import terminé — ${ok} succès, ${fail} échec${fail > 1 ? "s" : ""}`);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Importer des locataires (CSV)</DialogTitle>
          <DialogDescription>
            Chaque ligne valide crée un locataire — le type inconnu ou absent vaut « Personne physique ».
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* 1. Modèle */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-secondary/40 px-3 py-2.5">
            <p className="text-[12.5px] text-muted-foreground">
              Colonnes attendues : Nom, Type, Email, Téléphone, N° pièce d&apos;identité, Profession, Employeur, Garant, Adresse, Notes.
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
                        <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Type</th>
                        <th className="hidden px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground sm:table-cell">Contact</th>
                        <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">Contrôle</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.line} className="border-b last:border-0">
                          <td className="tnum px-3 py-1.5 text-muted-foreground">{r.line}</td>
                          <td className="max-w-40 truncate px-3 py-1.5" title={r.name || undefined}>{r.name || "—"}</td>
                          <td className="px-3 py-1.5">{r.typeLabel}</td>
                          <td className="hidden max-w-36 truncate px-3 py-1.5 text-muted-foreground sm:table-cell">{r.contact}</td>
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
            {busy ? `Import ${progress.done}/${progress.total}…` : `Importer ${valid.length} locataire${valid.length > 1 ? "s" : ""}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
