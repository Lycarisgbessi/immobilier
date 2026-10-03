"use client";

// ————— Interventions & incidents : déclaration, suivi, clôture, conversion en charge —————
import * as React from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiPatch, apiDelete } from "@/lib/client";
import {
  EmptyState, Field, inputCls, KpiCard, Money, PageHeader, SectionCard, SkeletonRows,
  StatusBadge, useCanWrite,
} from "@/components/app/ui/bits";
import { CHARGE_CATEGORIES, label, type BadgeTone } from "@/lib/constants";
import { fmtDate, toInputDate } from "@/lib/format";
import type { LeaseItem, PropertyItem } from "@/lib/types";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Switch } from "@/components/ui/switch";
import {
  ArrowRightLeft, CheckCircle2, Pencil, Play, Plus, Receipt, Trash2, Wrench, XCircle,
} from "lucide-react";

/* ————————————————————— Types & libellés ————————————————————— */

type Severity = "LOW" | "MEDIUM" | "HIGH" | "URGENT";
type Status = "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CANCELLED";

interface IncidentItem {
  id: string;
  propertyId: string | null;
  propertyName: string | null;
  leaseId: string | null;
  tenantName: string | null;
  title: string;
  description: string | null;
  severity: Severity;
  status: Status;
  reportedAt: string;
  resolvedAt: string | null;
  cost: number | null;
  chargeId: string | null;
}

const SEVERITY_LABEL: Record<Severity, string> = {
  LOW: "Faible",
  MEDIUM: "Moyenne",
  HIGH: "Haute",
  URGENT: "Urgente",
};

const SEVERITY_TONE: Record<Severity, BadgeTone> = {
  LOW: "neutral",
  MEDIUM: "accent",
  HIGH: "danger",
  URGENT: "danger",
};

const STATUS_LABEL: Record<Status, string> = {
  OPEN: "Ouverte",
  IN_PROGRESS: "En cours",
  RESOLVED: "Résolue",
  CANCELLED: "Annulée",
};

const STATUS_TONE: Record<Status, BadgeTone> = {
  OPEN: "warning",
  IN_PROGRESS: "accent",
  RESOLVED: "success",
  CANCELLED: "neutral",
};

async function invalidateIncidents(qc: QueryClient, extra: string[][] = []) {
  await Promise.all(
    [["incidents"], ["agenda"], ...extra].map((key) => qc.invalidateQueries({ queryKey: key }))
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

const filterCls =
  "h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:border-primary/60 focus-visible:outline-none";

/* ————————————————————— Vue ————————————————————— */

export function IncidentsView() {
  const canWrite = useCanWrite();
  const qc = useQueryClient();

  const [statusFilter, setStatusFilter] = React.useState<"" | Status>("");
  const [severityFilter, setSeverityFilter] = React.useState<"" | Severity>("");
  const [search, setSearch] = React.useState("");

  const [formOpen, setFormOpen] = React.useState(false);
  const [editIncident, setEditIncident] = React.useState<IncidentItem | null>(null);
  const [closeIncident, setCloseIncident] = React.useState<IncidentItem | null>(null);
  const [convertIncident, setConvertIncident] = React.useState<IncidentItem | null>(null);
  const [cancelIncident, setCancelIncident] = React.useState<IncidentItem | null>(null);
  const [deleteIncident, setDeleteIncident] = React.useState<IncidentItem | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["incidents"],
    queryFn: () => apiGet<{ incidents: IncidentItem[] }>("/api/incidents"),
  });
  const { data: propsData } = useQuery({
    queryKey: ["properties"],
    queryFn: () => apiGet<{ properties: PropertyItem[] }>("/api/properties"),
  });

  const incidents = data?.incidents ?? [];
  const properties = propsData?.properties ?? [];

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return incidents.filter(
      (i) =>
        (!statusFilter || i.status === statusFilter) &&
        (!severityFilter || i.severity === severityFilter) &&
        (!q ||
          i.title.toLowerCase().includes(q) ||
          (i.propertyName ?? "").toLowerCase().includes(q))
    );
  }, [incidents, statusFilter, severityFilter, search]);

  const kpis = React.useMemo(() => {
    let open = 0;
    let urgent = 0;
    let inProgress = 0;
    let costResolved = 0;
    for (const i of incidents) {
      if (i.status === "OPEN") open += 1;
      if (i.status === "IN_PROGRESS") inProgress += 1;
      if (i.severity === "URGENT" && (i.status === "OPEN" || i.status === "IN_PROGRESS")) urgent += 1;
      if (i.status === "RESOLVED" && i.cost != null) costResolved += i.cost;
    }
    return { open, urgent, inProgress, costResolved };
  }, [incidents]);

  async function changeStatus(i: IncidentItem, status: Status) {
    try {
      await apiPatch(`/api/incidents/${i.id}`, { status });
      toast.success(
        status === "IN_PROGRESS"
          ? "Intervention démarrée"
          : status === "CANCELLED"
            ? "Intervention annulée"
            : "Statut mis à jour"
      );
      setCancelIncident(null);
      await invalidateIncidents(qc);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    }
  }

  async function remove(i: IncidentItem) {
    try {
      await apiDelete(`/api/incidents/${i.id}`);
      toast.success("Intervention supprimée");
      setDeleteIncident(null);
      await invalidateIncidents(qc);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Interventions & incidents"
        subtitle="Déclarations, suivi des réparations et conversion des coûts en charges"
        actions={
          canWrite ? (
            <Button onClick={() => setFormOpen(true)}>
              <Plus className="size-4" /> Nouvelle intervention
            </Button>
          ) : undefined
        }
      />

      {/* KPI */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Ouvertes"
          value={<span className="tnum">{kpis.open}</span>}
          hint="En attente de prise en charge"
          loading={isLoading}
        />
        <KpiCard
          label="Urgentes"
          value={<span className="tnum">{kpis.urgent}</span>}
          hint="Gravité urgente non résolue"
          tone="accent"
          loading={isLoading}
        />
        <KpiCard
          label="En cours"
          value={<span className="tnum">{kpis.inProgress}</span>}
          hint="Interventions démarrées"
          loading={isLoading}
        />
        <KpiCard
          label="Coût cumulé (résolues)"
          value={<Money value={kpis.costResolved} short />}
          hint="Somme des coûts des interventions clôturées"
          tone="out"
          loading={isLoading}
        />
      </div>

      {/* Registre */}
      <SectionCard
        title="Registre des interventions"
        subtitle={`${filtered.length} intervention${filtered.length > 1 ? "s" : ""} affichée${filtered.length > 1 ? "s" : ""}`}
        bodyClassName="p-0"
      >
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher un intitulé ou un bien…"
            aria-label="Rechercher une intervention"
            className={`${filterCls} w-full max-w-xs`}
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "" | Status)}
            className={`${filterCls} w-40`}
            aria-label="Filtrer par statut"
          >
            <option value="">Tous les statuts</option>
            <option value="OPEN">Ouvertes</option>
            <option value="IN_PROGRESS">En cours</option>
            <option value="RESOLVED">Résolues</option>
            <option value="CANCELLED">Annulées</option>
          </select>
          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as "" | Severity)}
            className={`${filterCls} w-40`}
            aria-label="Filtrer par gravité"
          >
            <option value="">Toutes gravités</option>
            <option value="LOW">Faible</option>
            <option value="MEDIUM">Moyenne</option>
            <option value="HIGH">Haute</option>
            <option value="URGENT">Urgente</option>
          </select>
        </div>

        {isLoading ? (
          <div className="p-4">
            <SkeletonRows rows={6} />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Wrench}
            title="Aucune intervention"
            hint={
              incidents.length === 0
                ? "Déclarez un incident pour en suivre le traitement et le coût."
                : "Aucune intervention ne correspond aux filtres."
            }
            action={
              canWrite && incidents.length === 0 ? (
                <Button onClick={() => setFormOpen(true)}>
                  <Plus className="size-4" /> Nouvelle intervention
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="max-h-[640px] divide-y overflow-y-auto">
            {filtered.map((i) => (
              <li key={i.id} className="px-4 py-3.5 transition-colors hover:bg-secondary/40 md:px-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge
                        label={SEVERITY_LABEL[i.severity]}
                        tone={SEVERITY_TONE[i.severity]}
                        className={
                          i.severity === "URGENT"
                            ? "border-destructive bg-destructive text-destructive-foreground"
                            : undefined
                        }
                      />
                      <StatusBadge label={STATUS_LABEL[i.status]} tone={STATUS_TONE[i.status]} />
                      {i.chargeId && <StatusBadge label="Convertie en charge" tone="success" />}
                    </div>
                    <p className="mt-1.5 text-[14px] font-medium leading-tight">{i.title}</p>
                    {i.description && (
                      <p className="mt-0.5 line-clamp-2 text-[12.5px] text-muted-foreground">
                        {i.description}
                      </p>
                    )}
                    <p className="mt-1.5 text-[12px] text-muted-foreground">
                      {i.propertyName ?? "Sans bien rattaché"}
                      {i.tenantName ? ` · ${i.tenantName}` : ""}
                      {` · déclaré le ${fmtDate(i.reportedAt)}`}
                      {i.resolvedAt ? ` · résolue le ${fmtDate(i.resolvedAt)}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:flex-col sm:items-end">
                    {i.cost != null && (
                      <span className="tnum text-[13px] font-medium">
                        <Money value={i.cost} />
                      </span>
                    )}
                    {canWrite && (
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {i.status === "OPEN" && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-6 gap-1 rounded-sm px-2 text-[11px]"
                            onClick={() => changeStatus(i, "IN_PROGRESS")}
                            title="Démarrer l'intervention"
                          >
                            <Play className="size-3" /> Démarrer
                          </Button>
                        )}
                        {(i.status === "OPEN" || i.status === "IN_PROGRESS") && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-6 gap-1 rounded-sm px-2 text-[11px]"
                            onClick={() => setCloseIncident(i)}
                            title="Clôturer l'intervention"
                          >
                            <CheckCircle2 className="size-3" /> Clôturer
                          </Button>
                        )}
                        {(i.status === "OPEN" || i.status === "IN_PROGRESS") &&
                          i.propertyId &&
                          !i.chargeId && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-6 gap-1 rounded-sm px-2 text-[11px] text-primary hover:text-primary"
                              onClick={() => setConvertIncident(i)}
                              title="Convertir cette intervention en charge"
                            >
                              <ArrowRightLeft className="size-3" /> Convertir en charge
                            </Button>
                          )}
                        <button
                          onClick={() => setEditIncident(i)}
                          title="Modifier"
                          aria-label={`Modifier l'intervention ${i.title}`}
                          className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                        >
                          <Pencil className="size-3.5" />
                        </button>
                        {(i.status === "OPEN" || i.status === "IN_PROGRESS") && (
                          <button
                            onClick={() => setCancelIncident(i)}
                            title="Annuler l'intervention"
                            aria-label={`Annuler l'intervention ${i.title}`}
                            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-warning"
                          >
                            <XCircle className="size-3.5" />
                          </button>
                        )}
                        <button
                          onClick={() => setDeleteIncident(i)}
                          title="Supprimer"
                          aria-label={`Supprimer l'intervention ${i.title}`}
                          className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {/* Dialogs */}
      <IncidentFormDialog
        open={formOpen || !!editIncident}
        incident={editIncident}
        properties={properties}
        onClose={() => {
          setFormOpen(false);
          setEditIncident(null);
        }}
      />
      <CloseDialog incident={closeIncident} onClose={() => setCloseIncident(null)} />
      <ConvertDialog incident={convertIncident} onClose={() => setConvertIncident(null)} />

      {/* Confirmation : annulation */}
      <AlertDialog
        open={!!cancelIncident}
        onOpenChange={(v) => {
          if (!v) setCancelIncident(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Annuler cette intervention ?</AlertDialogTitle>
            <AlertDialogDescription>
              « {cancelIncident?.title} » passera au statut annulé. Cette action est réversible en
              remettant manuellement l'intervention en cours.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Retour</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => cancelIncident && changeStatus(cancelIncident, "CANCELLED")}
            >
              Annuler l'intervention
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation : suppression */}
      <AlertDialog
        open={!!deleteIncident}
        onOpenChange={(v) => {
          if (!v) setDeleteIncident(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer cette intervention ?</AlertDialogTitle>
            <AlertDialogDescription>
              « {deleteIncident?.title} » sera définitivement supprimée du registre.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Retour</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => deleteIncident && remove(deleteIncident)}
            >
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* ————— Dialog création / modification ————— */

function IncidentFormDialog({
  open,
  incident,
  properties,
  onClose,
}: {
  open: boolean;
  incident: IncidentItem | null; // null → création
  properties: PropertyItem[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = React.useState({
    title: "",
    description: "",
    severity: "MEDIUM" as Severity,
    propertyId: "",
    leaseId: "",
    reportedAt: toInputDate(new Date()),
  });
  const [busy, setBusy] = React.useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  React.useEffect(() => {
    if (!open) return;
    setForm({
      title: incident?.title ?? "",
      description: incident?.description ?? "",
      severity: incident?.severity ?? "MEDIUM",
      propertyId: incident?.propertyId ?? "",
      leaseId: incident?.leaseId ?? "",
      reportedAt: incident ? toInputDate(incident.reportedAt) : toInputDate(new Date()),
    });
  }, [open, incident]);

  // Baux du bien choisi (création uniquement — endpoint réservé au personnel)
  const { data: leasesData } = useQuery({
    queryKey: ["leases"],
    queryFn: () => apiGet<{ leases: LeaseItem[] }>("/api/leases"),
    enabled: open && !incident && !!form.propertyId,
  });
  const leases = (leasesData?.leases ?? []).filter((l) => l.propertyId === form.propertyId);

  async function save() {
    if (!form.title.trim()) {
      toast.error("L'intitulé est requis.");
      return;
    }
    setBusy(true);
    try {
      if (incident) {
        await apiPatch(`/api/incidents/${incident.id}`, {
          title: form.title.trim(),
          description: form.description.trim() || null,
          severity: form.severity,
        });
        toast.success("Intervention mise à jour");
      } else {
        await apiPost("/api/incidents", {
          title: form.title.trim(),
          description: form.description.trim() || undefined,
          propertyId: form.propertyId || undefined,
          leaseId: form.leaseId || undefined,
          severity: form.severity,
          reportedAt: form.reportedAt || undefined,
        });
        toast.success("Intervention déclarée");
      }
      await invalidateIncidents(qc);
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[540px]">
        <DialogHeader>
          <DialogTitle>{incident ? "Modifier l'intervention" : "Nouvelle intervention"}</DialogTitle>
          <DialogDescription>
            {incident
              ? "Ajustez l'intitulé, la description ou la gravité."
              : "Déclarez un incident sur un bien — il apparaîtra dans l'agenda jusqu'à sa résolution."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Intitulé" required className="col-span-2">
            <input
              value={form.title}
              onChange={(e) => set("title", e.target.value)}
              className={inputCls}
              placeholder="Ex. Fuite d'eau sous l'évier"
              maxLength={160}
            />
          </Field>
          <Field label="Description" optional className="col-span-2">
            <textarea
              value={form.description}
              onChange={(e) => set("description", e.target.value)}
              className={`${inputCls} h-20 py-2`}
              placeholder="Détails, localisation, interlocuteur…"
            />
          </Field>
          {!incident && (
            <>
              <Field label="Bien ou unité" optional>
                <select
                  value={form.propertyId}
                  onChange={(e) => {
                    set("propertyId", e.target.value);
                    set("leaseId", "");
                  }}
                  className={inputCls}
                >
                  <option value="">— Aucun —</option>
                  <PropertyOptions properties={properties} />
                </select>
              </Field>
              <Field
                label="Bail (locataire concerné)"
                optional
                hint={!form.propertyId ? "Choisissez d'abord un bien" : undefined}
              >
                <select
                  value={form.leaseId}
                  onChange={(e) => set("leaseId", e.target.value)}
                  className={inputCls}
                  disabled={!form.propertyId}
                >
                  <option value="">— Aucun —</option>
                  {leases.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.tenantName} — du {fmtDate(l.startDate)} au {fmtDate(l.endDate)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Gravité">
                <select
                  value={form.severity}
                  onChange={(e) => set("severity", e.target.value)}
                  className={inputCls}
                >
                  <option value="LOW">Faible</option>
                  <option value="MEDIUM">Moyenne</option>
                  <option value="HIGH">Haute</option>
                  <option value="URGENT">Urgente</option>
                </select>
              </Field>
              <Field label="Date de déclaration">
                <input
                  type="date"
                  value={form.reportedAt}
                  onChange={(e) => set("reportedAt", e.target.value)}
                  className={inputCls}
                />
              </Field>
            </>
          )}
          {incident && (
            <Field label="Gravité" className="col-span-2">
              <select
                value={form.severity}
                onChange={(e) => set("severity", e.target.value)}
                className={inputCls}
              >
                <option value="LOW">Faible</option>
                <option value="MEDIUM">Moyenne</option>
                <option value="HIGH">Haute</option>
                <option value="URGENT">Urgente</option>
              </select>
            </Field>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={busy}>
            {incident ? "Enregistrer" : "Déclarer l'intervention"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ————— Dialog clôture (coût optionnel) ————— */

function CloseDialog({
  incident,
  onClose,
}: {
  incident: IncidentItem | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [cost, setCost] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (incident) setCost(incident.cost != null ? String(incident.cost) : "");
  }, [incident]);

  async function save() {
    if (!incident) return;
    setBusy(true);
    try {
      await apiPatch(`/api/incidents/${incident.id}`, {
        status: "RESOLVED",
        ...(cost.trim() ? { cost: Number(cost.replace(/\s/g, "")) } : { cost: null }),
      });
      toast.success("Intervention clôturée");
      await invalidateIncidents(qc);
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!incident} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Clôturer l'intervention</DialogTitle>
          <DialogDescription>
            « {incident?.title} » passera au statut résolue. Le coût est facultatif mais alimente
            l'analyse et la conversion en charge.
          </DialogDescription>
        </DialogHeader>
        <Field label="Coût (GNF)" optional hint="Main-d'œuvre, pièces, matériaux…">
          <input
            type="number"
            min="0"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            className={inputCls}
            placeholder="Ex. 150000"
          />
        </Field>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Retour</Button>
          <Button onClick={save} disabled={busy}>Clôturer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ————— Dialog conversion en charge ————— */

function ConvertDialog({
  incident,
  onClose,
}: {
  incident: IncidentItem | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = React.useState({
    amount: "",
    category: "MAINTENANCE",
    paid: true,
    paidBy: "OWNER",
    date: toInputDate(new Date()),
    supplier: "",
    rebillable: false,
  });
  const [busy, setBusy] = React.useState(false);
  const set = (k: string, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));

  React.useEffect(() => {
    if (incident) {
      setForm((f) => ({
        ...f,
        amount: incident.cost != null ? String(incident.cost) : "",
        date: toInputDate(new Date()),
      }));
    }
  }, [incident]);

  async function save() {
    if (!incident) return;
    const amount = Number(form.amount.replace(/\s/g, ""));
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error("Indiquez le montant de la charge.");
      return;
    }
    setBusy(true);
    try {
      await apiPatch(`/api/incidents/${incident.id}`, {
        action: "convert",
        amount,
        category: form.category,
        paid: form.paid,
        paidBy: form.paidBy,
        date: form.date || undefined,
        supplier: form.supplier.trim() || undefined,
        rebillable: form.rebillable,
      });
      toast.success("Intervention convertie en charge");
      await invalidateIncidents(qc, [["charges"], ["dashboard"]]);
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!incident} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Convertir en charge</DialogTitle>
          <DialogDescription>
            Une charge sera créée sur « {incident?.propertyName ?? "le bien"} » et rattachée à
            l'intervention, qui passera au statut résolue.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Montant (GNF)" required>
            <input
              type="number"
              min="0"
              value={form.amount}
              onChange={(e) => set("amount", e.target.value)}
              className={inputCls}
              placeholder="Ex. 150000"
            />
          </Field>
          <Field label="Catégorie">
            <select
              value={form.category}
              onChange={(e) => set("category", e.target.value)}
              className={inputCls}
            >
              {Object.entries(CHARGE_CATEGORIES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="Payé par">
            <select
              value={form.paidBy}
              onChange={(e) => set("paidBy", e.target.value)}
              className={inputCls}
            >
              <option value="OWNER">Propriétaire</option>
              <option value="TENANT">Locataire</option>
            </select>
          </Field>
          <Field label="Date">
            <input
              type="date"
              value={form.date}
              onChange={(e) => set("date", e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="Fournisseur" optional>
            <input
              value={form.supplier}
              onChange={(e) => set("supplier", e.target.value)}
              className={inputCls}
              placeholder="Ex. Plomberie Kipé"
            />
          </Field>
          <div className="col-span-2 space-y-2.5 rounded-[10px] border bg-secondary/40 px-4 py-3">
            <label className="flex items-center justify-between gap-3 text-[13px]">
              <span>
                Charge payée
                <span className="block text-[11.5px] text-muted-foreground">
                  Sinon, elle apparaîtra dans les charges à payer
                </span>
              </span>
              <Switch
                checked={form.paid}
                onCheckedChange={(v) => set("paid", v)}
                aria-label="Charge payée"
              />
            </label>
            <label className="flex items-center justify-between gap-3 border-t pt-2.5 text-[13px]">
              <span>
                Refacturable au locataire
                <span className="block text-[11.5px] text-muted-foreground">
                  {label(CHARGE_CATEGORIES, form.category)} — {form.paidBy === "TENANT" ? "à la charge du locataire" : "à la charge du propriétaire"}
                </span>
              </span>
              <Switch
                checked={form.rebillable}
                onCheckedChange={(v) => set("rebillable", v)}
                aria-label="Refacturable au locataire"
              />
            </label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={busy}>
            <Receipt className="size-4" /> Créer la charge
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
