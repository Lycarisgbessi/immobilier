"use client";

// ————— Vue Hébergement (SUPERADMIN plateforme) — registre des agences hébergées —————
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client";
import { PageHeader, SectionCard, EmptyState } from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Building2, PauseCircle, PlayCircle } from "lucide-react";
import { fmtDate } from "@/lib/format";

type HostedAgency = {
  id: string;
  name: string;
  status: "TRIAL" | "ACTIVE" | "SUSPENDED";
  plan: "FREE" | "PRO";
  maxProperties: number;
  maxUsers: number;
  trialEndsAt: string | null;
  lastLoginAt: string | null;
  propertyCount: number;
  userCount: number;
  contact: { name?: string; email?: string } | null;
  createdAt: string;
};

const STATUS_TONE: Record<string, string> = {
  TRIAL: "text-warning",
  ACTIVE: "text-success",
  SUSPENDED: "text-destructive",
};

export function HostingView() {
  const qc = useQueryClient();
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [suspendTarget, setSuspendTarget] = React.useState<HostedAgency | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ["hosted-agencies"],
    queryFn: () => apiGet<{ agencies: HostedAgency[] }>("/api/saas/agencies"),
  });
  const agencies = data?.agencies ?? [];

  const act = async (agencyId: string, action: string, plan?: string) => {
    setBusyKey(agencyId + action);
    try {
      await apiPost("/api/saas/agencies", { agencyId, action, plan });
      toast.success("Action appliquée");
      setSuspendTarget(null);
      await qc.invalidateQueries({ queryKey: ["hosted-agencies"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action impossible");
    } finally {
      setBusyKey(null);
    }
  };

  const columns: Column<HostedAgency>[] = [
    {
      key: "name",
      label: "Agence",
      sortValue: (a) => a.name,
      render: (a) => (
        <span className="flex flex-col leading-tight">
          <span className="font-medium">{a.name}</span>
          {a.contact && (
            <span className="text-[11px] text-muted-foreground">
              {a.contact.name} · {a.contact.email}
            </span>
          )}
        </span>
      ),
    },
    {
      key: "status",
      label: "Statut",
      render: (a) => (
        <span className={"font-medium " + (STATUS_TONE[a.status] ?? "")}>
          {a.status === "TRIAL"
            ? "Essai" + (a.trialEndsAt ? ` jusqu'au ${fmtDate(a.trialEndsAt)}` : "")
            : a.status === "SUSPENDED"
              ? "Suspendue"
              : "Active"}
        </span>
      ),
    },
    { key: "plan", label: "Plan", render: (a) => <span>{a.plan === "PRO" ? "Pro" : "Gratuit"}</span> },
    {
      key: "usage",
      label: "Usage",
      render: (a) => (
        <span className="tnum text-[12.5px]">
          {a.propertyCount}/{a.maxProperties} biens · {a.userCount}/{a.maxUsers} utilisateurs
        </span>
      ),
    },
    {
      key: "lastLoginAt",
      label: "Dernière connexion",
      sortValue: (a) => a.lastLoginAt ?? "",
      render: (a) => <span className="text-[12.5px]">{a.lastLoginAt ? fmtDate(a.lastLoginAt) : "jamais"}</span>,
    },
    {
      key: "actions",
      label: "",
      align: "right",
      render: (a) =>
        a.status !== "SUSPENDED" ? (
          <button
            onClick={() => setSuspendTarget(a)}
            disabled={busyKey === a.id + "suspend"}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            title="Suspendre cette agence"
            aria-label={`Suspendre ${a.name}`}
          >
            <PauseCircle className="size-4" />
          </button>
        ) : (
          <button
            onClick={() => act(a.id, "reactivate")}
            disabled={busyKey === a.id + "reactivate"}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-success/10 hover:text-success"
            title="Réactiver cette agence"
            aria-label={`Réactiver ${a.name}`}
          >
            <PlayCircle className="size-4" />
          </button>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Hébergement"
        subtitle="Agences hébergées sur la plateforme — plans, quotas, suspension"
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[
          { l: "Agences hébergées", v: agencies.length },
          { l: "Actives ou essai", v: agencies.filter((a) => a.status !== "SUSPENDED").length },
          { l: "Suspendues", v: agencies.filter((a) => a.status === "SUSPENDED").length },
        ].map((k) => (
          <SectionCard key={k.l} bodyClassName="p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{k.l}</p>
            <p className="font-display text-[26px] font-medium tnum">{k.v}</p>
          </SectionCard>
        ))}
      </div>

      <SectionCard title="Registre des agences" bodyClassName="p-0">
        {isLoading ? (
          <div className="p-5">
            <div className="lux-skeleton h-40 rounded-md bg-secondary" />
          </div>
        ) : agencies.length === 0 ? (
          <div className="p-5">
            <EmptyState icon={Building2} title="Aucune agence hébergée" hint="Les inscriptions via « Nouvelle agence » apparaissent ici." />
          </div>
        ) : (
          <DataTable rows={agencies} getId={(a) => a.id} columns={columns} pageSize={15} />
        )}
      </SectionCard>

      <Dialog open={!!suspendTarget} onOpenChange={(v) => !v && setSuspendTarget(null)}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle className="font-display text-[20px] font-medium">
              Suspendre « {suspendTarget?.name} » ?
            </DialogTitle>
          </DialogHeader>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            Toute l'équipe de cette agence perdra l'accès immédiatement (écran de suspension).
            Les données sont conservées et la suspension est réversible.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSuspendTarget(null)}>Annuler</Button>
            <Button
              variant="destructive"
              disabled={busyKey === (suspendTarget?.id ?? "") + "suspend"}
              onClick={() => suspendTarget && act(suspendTarget.id, "suspend")}
            >
              <PauseCircle className="size-4" /> Suspendre
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
