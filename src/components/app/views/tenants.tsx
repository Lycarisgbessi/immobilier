"use client";

// ————— Locataires : portefeuille clients, fiche détaillée (baux, échéances, paiements), création / modification —————
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiPatch, apiDelete } from "@/lib/client";
import { useApp } from "@/lib/store";
import type { TenantItem, LeaseItem, DueItem, PaymentItem } from "@/lib/types";
import { fmtDate } from "@/lib/format";
import {
  TENANT_TYPES, LEASE_STATUS, LEASE_STATUS_TONE, DUE_STATUS, DUE_STATUS_TONE, PAYMENT_METHODS, label,
} from "@/lib/constants";
import {
  PageHeader, SectionCard, Money, StatusBadge, ProgressLux, Field, inputCls, SkeletonRows,
} from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Users, User, Building2, Pencil, Trash2, Plus, ShieldCheck, FileSignature, CalendarClock, Receipt } from "lucide-react";
import { cn } from "@/lib/utils";

interface TenantDetail {
  tenant: TenantItem;
  leases: LeaseItem[];
  dues: DueItem[];
  payments: PaymentItem[];
}

/* ——— Écran principal ——— */

export function TenantsView() {
  const tenantId = useApp((s) => s.tenantId); // arrivée depuis la palette de commandes
  const createKind = useApp((s) => s.createKind);
  const openCreate = useApp((s) => s.openCreate);
  const setView = useApp((s) => s.setView);

  const [detailId, setDetailId] = React.useState<string | null>(tenantId);
  const [createOpen, setCreateOpen] = React.useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["tenants"],
    queryFn: () => apiGet<{ tenants: TenantItem[] }>("/api/tenants"),
  });
  const tenants = data?.tenants ?? [];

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
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" /> Nouveau locataire
          </Button>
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
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" /> Nouveau locataire
            </Button>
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
          <Button
            variant="outline"
            onClick={remove}
            disabled={!t}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="size-4" /> Supprimer
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={onClose}>Fermer</Button>
            <Button onClick={() => setEditOpen(true)} disabled={!t}>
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
