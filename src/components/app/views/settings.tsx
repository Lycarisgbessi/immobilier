"use client";

// ————— Paramètres — agence, utilisateurs, journal d'audit, taxes, devises, comptes —————
import * as React from "react";
import { useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiPut, apiPatch, apiDelete } from "@/lib/client";
import type {
  Agency, TaxItem, FxItem, AccountItem, SessionUser, UserAdminItem, AuditLogItem, Owner,
} from "@/lib/types";
import { USER_ROLES, ACCOUNT_TYPES, label } from "@/lib/constants";
import { fmtDate, fmtDateLong, fmtDateTime, fmtMoney, toInputDate } from "@/lib/format";
import {
  PageHeader, SectionCard, Money, StatusBadge, Field, inputCls, EmptyState,
} from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import {
  Building2, Landmark, Plus, Trash2, Users, Wallet, Percent, Coins,
  Download, Pencil, KeyRound, Lock, ScrollText, ShieldCheck, Copy, Hash, History, Info,
  MonitorSmartphone, RefreshCw, Rocket, CheckCircle2,
} from "lucide-react";
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction,
} from "@/components/ui/alert-dialog";

type SettingsUser = { id: string; name: string; email: string; role: string; active: boolean; createdAt: string };
/** Agency enrichie des champs de sécurité exposés par GET /api/settings (compteur de numérotation, rétention audit) */
type AgencyWithCounters = Agency & { invoiceCounter?: number; auditRetentionDays?: number };
type SettingsData = {
  agency: AgencyWithCounters;
  taxes: TaxItem[];
  fxRates: FxItem[];
  accounts: AccountItem[];
  users: SettingsUser[];
};

export function SettingsView() {
  const { data, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: () => apiGet<SettingsData>("/api/settings"),
  });
  const { data: sessionData } = useQuery({
    queryKey: ["session"],
    queryFn: () => apiGet<{ user: SessionUser | null }>("/api/auth/session"),
    staleTime: 30_000,
  });
  const session = sessionData?.user ?? null;
  const isAdmin = session?.isAdmin ?? false;
  const isStaff = session?.isStaff !== false;

  // Sauvegarde complète (JSON) — réservée aux administrateurs
  const [backupBusy, setBackupBusy] = React.useState(false);
  const downloadBackup = async () => {
    setBackupBusy(true);
    try {
      const res = await fetch("/api/backup", { cache: "no-store" });
      if (!res.ok) {
        let msg = `Erreur ${res.status}`;
        try {
          const j = await res.json();
          if (j?.error) msg = j.error;
        } catch {
          /* corps non JSON */
        }
        toast.error(msg);
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") ?? "";
      const m = cd.match(/filename="?([^";]+)"?/);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = m?.[1] ?? "sauvegarde.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Sauvegarde téléchargée");
    } catch {
      toast.error("Téléchargement impossible");
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Paramètres"
        subtitle="Identité de l'agence, utilisateurs, journal d'audit et référentiels financiers"
        actions={
          isAdmin ? (
            <Button variant="outline" onClick={downloadBackup} disabled={backupBusy}>
              <Download className="size-4" />
              {backupBusy ? "Préparation…" : "Télécharger la sauvegarde (JSON)"}
            </Button>
          ) : undefined
        }
      />

      <Tabs defaultValue="agency">
        <TabsList className="h-9 w-full justify-start gap-1 overflow-x-auto rounded-md border bg-card p-1 sm:w-auto">
          <TabsTrigger value="agency" className="gap-1.5 px-3 text-[12.5px]"><Building2 className="size-3.5" /> Agence</TabsTrigger>
          <TabsTrigger value="users" className="gap-1.5 px-3 text-[12.5px]"><Users className="size-3.5" /> Utilisateurs</TabsTrigger>
          {isAdmin && (
            <TabsTrigger value="security" className="gap-1.5 px-3 text-[12.5px]"><ShieldCheck className="size-3.5" /> Sécurité</TabsTrigger>
          )}
          {isStaff && (
            <TabsTrigger value="audit" className="gap-1.5 px-3 text-[12.5px]"><ScrollText className="size-3.5" /> Journal d'audit</TabsTrigger>
          )}
          {isStaff && (
            <TabsTrigger value="app" className="gap-1.5 px-3 text-[12.5px]"><MonitorSmartphone className="size-3.5" /> Application</TabsTrigger>
          )}
          <TabsTrigger value="taxes" className="gap-1.5 px-3 text-[12.5px]"><Percent className="size-3.5" /> Taxes</TabsTrigger>
          <TabsTrigger value="fx" className="gap-1.5 px-3 text-[12.5px]"><Coins className="size-3.5" /> Devises</TabsTrigger>
          <TabsTrigger value="accounts" className="gap-1.5 px-3 text-[12.5px]"><Wallet className="size-3.5" /> Comptes</TabsTrigger>
        </TabsList>

        <TabsContent value="agency" className="mt-4">
          {isLoading ? (
            <div className="lux-skeleton h-96 rounded-[14px] bg-secondary" />
          ) : (
            <AgencyTab agency={data?.agency} isAdmin={isAdmin} />
          )}
        </TabsContent>
        <TabsContent value="users" className="mt-4">
          <UsersTab session={session} settingsUsers={data?.users ?? []} loading={isLoading} />
        </TabsContent>
        {isAdmin && (
          <TabsContent value="security" className="mt-4">
            <SecurityTab agency={data?.agency} />
          </TabsContent>
        )}
        {isStaff && (
          <TabsContent value="audit" className="mt-4">
            <AuditTab />
          </TabsContent>
        )}
        <TabsContent value="taxes" className="mt-4">
          <TaxesTab taxes={data?.taxes ?? []} loading={isLoading} isAdmin={isAdmin} />
        </TabsContent>
        <TabsContent value="fx" className="mt-4">
          <FxTab fxRates={data?.fxRates ?? []} loading={isLoading} isAdmin={isAdmin} />
        </TabsContent>
        <TabsContent value="accounts" className="mt-4">
          <AccountsTab accounts={data?.accounts ?? []} loading={isLoading} isAdmin={isAdmin} />
        </TabsContent>
        {isStaff && (
          <TabsContent value="app" className="mt-4">
            <AppTab isAdmin={isAdmin} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}

function useInvalidateSettings() {
  const qc = useQueryClient();
  return React.useCallback(() => {
    qc.invalidateQueries({ queryKey: ["settings"] });
    qc.invalidateQueries({ queryKey: ["bootstrap"] });
  }, [qc]);
}

/* ————— Onglet Agence ————— */
function AgencyTab({ agency, isAdmin }: { agency?: Agency; isAdmin: boolean }) {
  const invalidate = useInvalidateSettings();
  const [form, setForm] = React.useState({
    name: "", monogram: "", accentColor: "#b08d57", address: "", phone: "",
    email: "", legalMentions: "", invoicePrefix: "", receiptPrefix: "",
  });
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!agency) return;
    setForm({
      name: agency.name ?? "",
      monogram: agency.monogram ?? "",
      accentColor: agency.accentColor ?? "#b08d57",
      address: agency.address ?? "",
      phone: agency.phone ?? "",
      email: agency.email ?? "",
      legalMentions: agency.legalMentions ?? "",
      invoicePrefix: agency.invoicePrefix ?? "",
      receiptPrefix: agency.receiptPrefix ?? "",
    });
  }, [agency]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async () => {
    if (!form.name.trim()) {
      toast.error("Le nom de l'agence est requis.");
      return;
    }
    setBusy(true);
    try {
      await apiPut("/api/settings", {
        name: form.name.trim(),
        monogram: form.monogram.trim().toUpperCase().slice(0, 2),
        accentColor: form.accentColor,
        address: form.address.trim() || null,
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        legalMentions: form.legalMentions.trim() || null,
        invoicePrefix: form.invoicePrefix.trim(),
        receiptPrefix: form.receiptPrefix.trim(),
      });
      invalidate();
      toast.success("Paramètres de l'agence enregistrés");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Enregistrement impossible");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <SectionCard title="Identité de l'agence" subtitle="Ces informations apparaissent sur les factures et quittances" className="lg:col-span-2">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Nom de l'agence" required>
            <input value={form.name} onChange={set("name")} className={inputCls} placeholder="Domaine Conakry" />
          </Field>
          <Field label="Monogramme" hint="Deux lettres affichées dans le logo carré">
            <input
              value={form.monogram}
              onChange={(e) => setForm((f) => ({ ...f, monogram: e.target.value.toUpperCase().slice(0, 2) }))}
              className={inputCls}
              placeholder="DC"
              maxLength={2}
            />
          </Field>
          <Field label="Adresse">
            <input value={form.address} onChange={set("address")} className={inputCls} placeholder="Kaloum, rue KA 012, Conakry" />
          </Field>
          <Field label="Téléphone">
            <input value={form.phone} onChange={set("phone")} className={inputCls} placeholder="+224 622 00 00 00" />
          </Field>
          <Field label="Email">
            <input type="email" value={form.email} onChange={set("email")} className={inputCls} placeholder="contact@domaine.gn" />
          </Field>
          <Field label="Couleur d'accent" hint="Utilisée pour le monogramme et les filets des documents">
            <div className="flex items-center gap-3">
              <input
                type="color"
                value={form.accentColor}
                onChange={set("accentColor")}
                aria-label="Choisir la couleur d'accent"
                className="h-9 w-14 cursor-pointer rounded-md border border-input bg-background p-1"
              />
              <span className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
                <span
                  className="inline-flex size-7 items-center justify-center rounded-[7px] font-display text-[12px] font-semibold text-white"
                  style={{ backgroundColor: form.accentColor }}
                >
                  {form.monogram || "D"}
                </span>
                <span className="tnum uppercase">{form.accentColor}</span>
              </span>
            </div>
          </Field>
          <Field label="Préfixe des factures" hint="Ex. FA-2026-">
            <input value={form.invoicePrefix} onChange={set("invoicePrefix")} className={inputCls} />
          </Field>
          <Field label="Préfixe des quittances" hint="Ex. QU-2026-">
            <input value={form.receiptPrefix} onChange={set("receiptPrefix")} className={inputCls} />
          </Field>
        </div>

        <Field label="Mentions légales" className="mt-4" hint="Portées en pied de chaque document imprimé">
          <textarea value={form.legalMentions} onChange={set("legalMentions")} rows={3} className={`${inputCls} h-auto py-2`} />
        </Field>

        <div className="mt-5 flex items-center justify-end gap-3">
          {!isAdmin && (
            <span className="text-[12px] text-muted-foreground">
              Modification réservée aux administrateurs.
            </span>
          )}
          <Button onClick={submit} disabled={busy || !isAdmin}>
            {busy ? "Enregistrement…" : "Enregistrer"}
          </Button>
        </div>
      </SectionCard>

      <div className="space-y-4">
        <SectionCard title="Devise de référence" subtitle="Réservée à la configuration système">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-[9px] bg-primary/10 font-display text-[15px] font-semibold text-primary">
              GNF
            </span>
            <div>
              <p className="text-[14px] font-medium">Franc guinéen (GNF)</p>
              <p className="text-[12.5px] text-muted-foreground">Sans décimales — tous les montants sont libellés en GNF.</p>
            </div>
          </div>
          <p className="mt-4 border-t pt-4 text-[12.5px] leading-relaxed text-muted-foreground">
            Les taux de conversion des autres devises sont gérés dans l'onglet Devises. Ils servent
            uniquement d'aide au calcul : la comptabilité reste tenue en GNF.
          </p>
        </SectionCard>

        {isAdmin && <PeriodLockCard agency={agency} />}
      </div>
    </div>
  );
}

/* ————— Verrouillage de période (admin) ————— */
function PeriodLockCard({ agency }: { agency?: Agency }) {
  const invalidate = useInvalidateSettings();
  const [lockDate, setLockDate] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setLockDate(agency?.lockedUntil ? toInputDate(agency.lockedUntil) : "");
  }, [agency?.lockedUntil]);

  const applyLock = async () => {
    if (!lockDate) {
      toast.error("Choisissez une date de verrouillage.");
      return;
    }
    setBusy(true);
    try {
      await apiPut("/api/settings", {
        lockedUntil: new Date(`${lockDate}T00:00:00`).toISOString(),
      });
      invalidate();
      toast.success(`Période verrouillée jusqu'au ${fmtDateLong(lockDate)}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Verrouillage impossible");
    } finally {
      setBusy(false);
    }
  };

  const liftLock = async () => {
    setBusy(true);
    try {
      await apiPut("/api/settings", { lockedUntil: null });
      invalidate();
      setLockDate("");
      toast.success("Verrou levé — les écritures rétroactives sont de nouveau possibles");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action impossible");
    } finally {
      setBusy(false);
    }
  };

  const locked = !!agency?.lockedUntil;

  return (
    <SectionCard title="Verrouillage de période" subtitle="Clôture comptable — écritures rétroactives">
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-[9px] bg-warning/10">
          <Lock className="size-4 text-warning" aria-hidden="true" />
        </span>
        <div>
          {locked ? (
            <>
              <p className="text-[13.5px] font-medium leading-tight">
                Verrouillée jusqu'au {fmtDateLong(agency!.lockedUntil!)}
              </p>
              <p className="text-[12px] text-muted-foreground">Les écritures antérieures sont rejetées.</p>
            </>
          ) : (
            <>
              <p className="text-[13.5px] font-medium leading-tight">Aucun verrou actif</p>
              <p className="text-[12px] text-muted-foreground">Toutes les périodes sont modifiables.</p>
            </>
          )}
        </div>
      </div>
      <Field
        label="Verrouiller jusqu'au"
        className="mt-4"
        hint="Aucune écriture financière antérieure à cette date ne sera acceptée"
      >
        <input
          type="date"
          value={lockDate}
          onChange={(e) => setLockDate(e.target.value)}
          className={inputCls}
          aria-label="Date de verrouillage de période"
        />
      </Field>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={applyLock} disabled={busy || !lockDate}>
          {busy ? "Application…" : "Appliquer le verrou"}
        </Button>
        {locked && (
          <Button size="sm" variant="outline" onClick={liftLock} disabled={busy}>
            Lever le verrou
          </Button>
        )}
      </div>
    </SectionCard>
  );
}

/* ————— Onglet Sécurité (admin) ————— */

/** Demande de réinitialisation en attente — contrat GET /api/password-resets */
type PasswordResetRequest = {
  id: string;
  token: string;
  userName: string;
  userEmail: string;
  userRole?: string;
  createdAt: string;
  expiresAt: string;
};

function SecurityTab({ agency }: { agency?: AgencyWithCounters }) {
  return (
    <div className="space-y-4">
      <PasswordResetRequests />
      <InvoiceCounterCard agency={agency} />
      <AuditRetentionCard agency={agency} />
    </div>
  );
}

/** Demandes de réinitialisation en attente : sans service e-mail, l'agence transmet le code manuellement. */
function PasswordResetRequests() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["password-resets"],
    queryFn: () => apiGet<{ requests: PasswordResetRequest[] }>("/api/password-resets"),
    refetchInterval: 30_000,
  });
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const requests = data?.requests ?? [];

  const invalidate = React.useCallback(() => {
    qc.invalidateQueries({ queryKey: ["password-resets"] });
  }, [qc]);

  const copyToken = async (r: PasswordResetRequest) => {
    try {
      await navigator.clipboard.writeText(r.token);
      toast.success(`Code copié pour ${r.userName}`);
    } catch {
      toast.error("Copie impossible — autorisez l'accès au presse-papiers.");
    }
  };

  const revoke = async (r: PasswordResetRequest) => {
    if (!confirm(`Révoquer le code de réinitialisation de ${r.userName} (${r.userEmail}) ?`)) return;
    setBusyId(r.id);
    try {
      await apiDelete(`/api/password-resets?id=${r.id}`);
      toast.success("Code révoqué");
      invalidate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Révocation impossible");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <SectionCard
      title="Demandes de réinitialisation"
      subtitle="Codes à usage unique en attente de transmission"
      bodyClassName="p-4"
    >
      <p className="mb-4 flex items-start gap-2.5 rounded-md border bg-secondary/50 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
        <span>
          Sans service e-mail, transmettez ce code au demandeur par téléphone ou WhatsApp.
          Valable 30 minutes. Tout administrateur peut réinitialiser le mot de passe de
          n'importe quel compte — réservez le rôle ADMIN aux personnes de confiance.
        </span>
      </p>

      {isLoading ? (
        <div className="lux-skeleton h-24 rounded-[10px] bg-secondary" />
      ) : requests.length === 0 ? (
        <EmptyState
          icon={KeyRound}
          title="Aucune demande en attente"
          hint="Les demandes de réinitialisation de mot de passe apparaissent ici, avec leur code à transmettre."
        />
      ) : (
        <div className="max-h-[420px] space-y-3 overflow-y-auto">
          {requests.map((r) => {
            const busy = busyId === r.id;
            return (
              <div key={r.id} className="rounded-[10px] border bg-background/60 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium leading-tight">{r.userName}</p>
                    <p className="mt-0.5 truncate text-[12.5px] text-muted-foreground">{r.userEmail}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => copyToken(r)}>
                      <Copy className="size-3.5" /> Copier le code
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => revoke(r)}
                      disabled={busy}
                    >
                      <Trash2 className="size-3.5" /> Révoquer
                    </Button>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 border-t pt-3 text-[12.5px] text-muted-foreground">
                  <span className="tnum">Demandée le {fmtDateTime(r.createdAt)}</span>
                  <span className="tnum">Expire le {fmtDateTime(r.expiresAt)}</span>
                </div>
                <p className="mt-2.5">
                  <code
                    className="inline-block max-w-full truncate rounded bg-secondary px-2 py-1 font-mono text-[12px] tracking-wide"
                    title={r.token}
                  >
                    {r.token}
                  </code>
                </p>
              </div>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}

/** Numérotation des pièces comptables — compteur partagé factures/quittances (recalage administrateur). */
function InvoiceCounterCard({ agency }: { agency?: AgencyWithCounters }) {
  const invalidate = useInvalidateSettings();
  const [value, setValue] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (agency) setValue(String(agency.invoiceCounter ?? 0));
  }, [agency]);

  const submit = async () => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 999_999) {
      toast.error("Compteur invalide — entier entre 0 et 999 999.");
      return;
    }
    setBusy(true);
    try {
      await apiPut("/api/settings", { invoiceCounter: n });
      invalidate();
      toast.success("Numérotation enregistrée");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Enregistrement impossible");
    } finally {
      setBusy(false);
    }
  };

  const year = new Date().getFullYear();
  const preview = `${agency?.receiptPrefix || "QU"}-${year}-${String(
    Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0)
  ).padStart(4, "0")}`;

  return (
    <SectionCard
      title="Numérotation des pièces comptables"
      subtitle="Compteur séquentiel des factures et quittances"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,220px)_1fr] sm:items-start">
        <Field label="Prochain numéro" hint={`Compteur actuel : ${agency?.invoiceCounter ?? 0}`}>
          <input
            type="number"
            min={0}
            max={999999}
            step={1}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className={inputCls}
            aria-label="Prochain numéro de la séquence de numérotation"
          />
        </Field>
        <div className="flex h-full flex-col justify-center gap-3">
          <p className="flex items-center gap-2.5 text-[12.5px] leading-relaxed text-muted-foreground">
            <Hash className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span>
              Prochaine quittance émise :{" "}
              <code className="tnum rounded bg-secondary px-1.5 py-0.5 font-mono text-[12px] text-foreground">
                {preview}
              </code>
            </span>
          </p>
          <div>
            <Button size="sm" onClick={submit} disabled={busy || value === ""}>
              {busy ? "Enregistrement…" : "Enregistrer"}
            </Button>
          </div>
        </div>
      </div>
      <p className="mt-4 border-t pt-3 text-[12.5px] leading-relaxed text-muted-foreground">
        Chaque pièce émise consomme le compteur puis l&apos;incrémente. Recalez-le uniquement pour
        rattraper un écart de numérotation (reprise de comptabilité, historique importé).
      </p>
    </SectionCard>
  );
}

/** Rétention du journal d'audit : purge automatique par ancienneté + purge manuelle. */
function AuditRetentionCard({ agency }: { agency?: AgencyWithCounters }) {
  const qc = useQueryClient();
  const invalidate = useInvalidateSettings();
  const [value, setValue] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [purgeOpen, setPurgeOpen] = React.useState(false);
  const [purgeBusy, setPurgeBusy] = React.useState(false);

  React.useEffect(() => {
    if (agency) setValue(String(agency.auditRetentionDays ?? 0));
  }, [agency]);

  const submit = async () => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 3650) {
      toast.error("Rétention invalide — entier entre 0 et 3650 jours.");
      return;
    }
    setBusy(true);
    try {
      await apiPut("/api/settings", { auditRetentionDays: n });
      invalidate();
      toast.success(
        n === 0
          ? "Rétention désactivée — aucune purge automatique"
          : `Purge automatique des entrées de plus de ${n} jours`
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Enregistrement impossible");
    } finally {
      setBusy(false);
    }
  };

  const purge = async () => {
    setPurgeBusy(true);
    try {
      const res = await apiPost<{ deleted: number }>("/api/audit", {});
      await qc.invalidateQueries({ queryKey: ["audit"] });
      setPurgeOpen(false);
      const n = res.deleted ?? 0;
      toast.success(
        n === 0 ? "Aucune entrée à purger" : n === 1 ? "1 entrée purgée" : `${n} entrées purgées`
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Purge impossible");
    } finally {
      setPurgeBusy(false);
    }
  };

  const current = agency?.auditRetentionDays ?? 0;

  return (
    <SectionCard
      title="Journal d'audit — rétention"
      subtitle="Durée de conservation des entrées et purge manuelle"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,240px)_1fr] sm:items-start">
        <Field
          label="Purger automatiquement les entrées de plus de (jours)"
          hint={`0 = jamais — valeur actuelle : ${current} jour${current > 1 ? "s" : ""}`}
        >
          <input
            type="number"
            min={0}
            max={3650}
            step={1}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className={inputCls}
            aria-label="Durée de rétention du journal d'audit en jours"
          />
        </Field>
        <div className="flex h-full flex-col justify-center gap-3">
          <p className="flex items-start gap-2.5 text-[12.5px] leading-relaxed text-muted-foreground">
            <History className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span>
              Les entrées plus anciennes que cette durée sont supprimées lors de la consultation du
              journal. La purge manuelle, elle, efface tout l&apos;historique.
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={submit} disabled={busy || value === ""}>
              {busy ? "Enregistrement…" : "Enregistrer"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setPurgeOpen(true)}>
              Purger maintenant
            </Button>
          </div>
        </div>
      </div>

      <AlertDialog open={purgeOpen} onOpenChange={setPurgeOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Purger le journal d&apos;audit&nbsp;?</AlertDialogTitle>
            <AlertDialogDescription>
              Toutes les entrées du journal seront supprimées définitivement, y compris les plus
              récentes. Cette action est irréversible.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={purgeBusy}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                purge();
              }}
              disabled={purgeBusy}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {purgeBusy ? "Purge…" : "Purger"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SectionCard>
  );
}

/* ————— Onglet Utilisateurs ————— */
function UsersTab({
  session,
  settingsUsers,
  loading,
}: {
  session: SessionUser | null;
  settingsUsers: SettingsUser[];
  loading?: boolean;
}) {
  const isAdmin = session?.isAdmin ?? false;
  if (!isAdmin) {
    return <UsersReadOnly users={settingsUsers} loading={loading} />;
  }
  return <UsersAdmin session={session} />;
}

/** Vue administrateur : CRUD complet via /api/users */
function UsersAdmin({ session }: { session: SessionUser | null }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["users"],
    queryFn: () => apiGet<{ users: UserAdminItem[] }>("/api/users"),
  });
  const users = data?.users ?? [];
  const [createOpen, setCreateOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<UserAdminItem | null>(null);
  const [pwTarget, setPwTarget] = React.useState<UserAdminItem | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const invalidate = React.useCallback(() => {
    qc.invalidateQueries({ queryKey: ["users"] });
  }, [qc]);

  const toggleActive = async (u: UserAdminItem) => {
    setBusyId(u.id);
    try {
      await apiPatch(`/api/users/${u.id}`, { active: !u.active });
      toast.success(u.active ? `Compte de ${u.name} désactivé` : `Compte de ${u.name} réactivé`);
      invalidate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action impossible");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (u: UserAdminItem) => {
    if (!confirm(`Supprimer définitivement le compte « ${u.name} » (${u.email}) ?`)) return;
    setBusyId(u.id);
    try {
      await apiDelete(`/api/users/${u.id}`);
      toast.success("Utilisateur supprimé");
      invalidate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Suppression impossible");
    } finally {
      setBusyId(null);
    }
  };

  const columns: Column<UserAdminItem>[] = [
    {
      key: "name",
      label: "Nom",
      sortValue: (u) => u.name,
      render: (u) => <span className="font-medium">{u.name}{u.id === session?.id && <span className="ml-1.5 text-[11px] text-muted-foreground">(vous)</span>}</span>,
    },
    {
      key: "email",
      label: "Email",
      sortValue: (u) => u.email,
      render: (u) => <span className="text-muted-foreground">{u.email}</span>,
    },
    {
      key: "role",
      label: "Rôle",
      sortValue: (u) => label(USER_ROLES, u.role),
      hideBelow: "sm",
      render: (u) => label(USER_ROLES, u.role),
    },
    {
      key: "ownerName",
      label: "Propriétaire lié",
      sortValue: (u) => u.ownerName ?? "",
      hideBelow: "md",
      render: (u) =>
        u.ownerName ? (
          <span title="Compte cloisonné sur le périmètre de ce propriétaire">{u.ownerName}</span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "active",
      label: "Actif",
      align: "center",
      sortValue: (u) => (u.active ? 1 : 0),
      render: (u) => (
        <span className={`inline-flex items-center gap-1.5 text-[12px] ${u.active ? "text-success" : "text-muted-foreground"}`}>
          <span className={`inline-block size-1.5 rounded-full ${u.active ? "bg-success" : "bg-muted-foreground/40"}`} />
          {u.active ? "Actif" : "Inactif"}
        </span>
      ),
    },
    {
      key: "actions",
      label: "",
      align: "right",
      width: "180px",
      render: (u) => {
        const self = u.id === session?.id;
        const busy = busyId === u.id;
        return (
          <div className="flex items-center justify-end gap-1.5">
            <Switch
              checked={u.active}
              disabled={busy || self}
              onCheckedChange={() => toggleActive(u)}
              aria-label={u.active ? `Désactiver ${u.name}` : `Réactiver ${u.name}`}
              title={self ? "Vous ne pouvez pas désactiver votre propre compte" : undefined}
            />
            <button
              onClick={() => setEditing(u)}
              disabled={busy}
              className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              aria-label={`Modifier ${u.name}`}
              title="Modifier"
            >
              <Pencil className="size-3.5" />
            </button>
            <button
              onClick={() => setPwTarget(u)}
              disabled={busy}
              className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              aria-label={`Réinitialiser le mot de passe de ${u.name}`}
              title="Réinitialiser le mot de passe"
            >
              <KeyRound className="size-3.5" />
            </button>
            <button
              onClick={() => remove(u)}
              disabled={busy || self}
              className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
              aria-label={`Supprimer ${u.name}`}
              title={self ? "Vous ne pouvez pas supprimer votre propre compte" : "Supprimer"}
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        );
      },
    },
  ];

  return (
    <SectionCard
      title="Utilisateurs"
      subtitle="Comptes ayant accès à l'espace de gestion — rôles, cloisonnement et activation"
      bodyClassName="p-4"
      actions={
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="size-4" /> Nouvel utilisateur
        </Button>
      }
    >
      <DataTable
        rows={users}
        getId={(u) => u.id}
        loading={isLoading}
        searchable
        searchPlaceholder="Rechercher un utilisateur…"
        emptyIcon={Users}
        emptyTitle="Aucun utilisateur"
        emptyHint="Créez les comptes de votre équipe : gestionnaires, comptables et propriétaires."
        emptyAction={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" /> Nouvel utilisateur
          </Button>
        }
        columns={columns}
        initialSort={{ key: "name", dir: "asc" }}
        pageSize={10}
      />

      <UserCreateDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={invalidate} />
      <UserEditDialog target={editing} onOpenChange={(v) => !v && setEditing(null)} onSaved={invalidate} />
      <UserPasswordDialog target={pwTarget} onOpenChange={(v) => !v && setPwTarget(null)} onSaved={invalidate} />
    </SectionCard>
  );
}

/** Vue lecture seule (non-admin) : l'ancien tableau avec la note */
function UsersReadOnly({ users, loading }: { users: SettingsUser[]; loading?: boolean }) {
  return (
    <SectionCard
      title="Utilisateurs"
      subtitle="Comptes ayant accès à l'espace de gestion"
      bodyClassName="p-0"
    >
      {loading ? (
        <div className="p-5"><div className="lux-skeleton h-24 rounded-md bg-secondary" /></div>
      ) : users.length === 0 ? (
        <EmptyState icon={Users} title="Aucun utilisateur" hint="Les comptes de l'agence apparaîtront ici." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="border-b bg-secondary/70 text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                <th className="px-5 py-2.5 text-left">Nom</th>
                <th className="px-5 py-2.5 text-left">Email</th>
                <th className="hidden px-5 py-2.5 text-left md:table-cell">Rôle</th>
                <th className="px-5 py-2.5 text-center">Actif</th>
                <th className="hidden px-5 py-2.5 text-right lg:table-cell">Créé le</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {users.map((u) => (
                <tr key={u.id} className="transition-colors hover:bg-secondary/40">
                  <td className="px-5 py-3 font-medium">{u.name}</td>
                  <td className="px-5 py-3 text-muted-foreground">{u.email}</td>
                  <td className="hidden px-5 py-3 md:table-cell">{label(USER_ROLES, u.role)}</td>
                  <td className="px-5 py-3 text-center">
                    <span className={`inline-flex items-center gap-1.5 text-[12px] ${u.active ? "text-success" : "text-muted-foreground"}`}>
                      <span className={`inline-block size-1.5 rounded-full ${u.active ? "bg-success" : "bg-muted-foreground/40"}`} />
                      {u.active ? "Actif" : "Inactif"}
                    </span>
                  </td>
                  <td className="hidden px-5 py-3 text-right tnum text-muted-foreground lg:table-cell">
                    {fmtDate(u.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t px-5 py-3 text-[12.5px] text-muted-foreground">
        La création et la gestion des comptes sont réservées aux administrateurs de l'agence.
      </p>
    </SectionCard>
  );
}

/** Liste des propriétaires pour le cloisonnement des comptes OWNER */
function useOwnersOptions() {
  const { data } = useQuery({
    queryKey: ["owners"],
    queryFn: () => apiGet<{ owners: Owner[] }>("/api/owners"),
  });
  return data?.owners ?? [];
}

function UserCreateDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  const owners = useOwnersOptions();
  const [form, setForm] = React.useState({
    name: "", email: "", password: "", role: "MANAGER", ownerId: "",
  });
  const [busy, setBusy] = React.useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    if (!form.name.trim() || !form.email.trim()) {
      toast.error("Le nom et l'email sont requis.");
      return;
    }
    if (form.password.length < 6) {
      toast.error("Le mot de passe doit contenir au moins 6 caractères.");
      return;
    }
    setBusy(true);
    try {
      await apiPost("/api/users", {
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role,
        ownerId: form.role === "OWNER" && form.ownerId ? form.ownerId : undefined,
      });
      onOpenChange(false);
      setForm({ name: "", email: "", password: "", role: "MANAGER", ownerId: "" });
      onCreated();
      toast.success("Utilisateur créé");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Création impossible");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-[22px] font-medium">Nouvel utilisateur</DialogTitle>
          <DialogDescription>
            Compte d'accès à l'espace de gestion de l'agence.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Nom" required>
            <input value={form.name} onChange={(e) => set("name", e.target.value)} className={inputCls} placeholder="Ex. Fatou Camara" />
          </Field>
          <Field label="Email" required hint="Sert d'identifiant de connexion">
            <input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} className={inputCls} placeholder="fatou@agence.gn" />
          </Field>
          <Field label="Mot de passe" required hint="6 caractères minimum">
            <input
              type="password"
              value={form.password}
              onChange={(e) => set("password", e.target.value)}
              className={inputCls}
              autoComplete="new-password"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Rôle" required>
              <select value={form.role} onChange={(e) => set("role", e.target.value)} className={inputCls} aria-label="Rôle de l'utilisateur">
                {Object.entries(USER_ROLES).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
            {form.role === "OWNER" && (
              <Field label="Propriétaire lié" hint="Cloisonne le compte sur ses biens">
                <select value={form.ownerId} onChange={(e) => set("ownerId", e.target.value)} className={inputCls} aria-label="Propriétaire lié">
                  <option value="">— Aucun —</option>
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              </Field>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Annuler</Button>
          <Button onClick={submit} disabled={busy}>{busy ? "Création…" : "Créer l'utilisateur"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UserEditDialog({
  target,
  onOpenChange,
  onSaved,
}: {
  target: UserAdminItem | null;
  onOpenChange: (v: boolean) => void;
  onSaved: () => void;
}) {
  const owners = useOwnersOptions();
  const [name, setName] = React.useState("");
  const [role, setRole] = React.useState("MANAGER");
  const [ownerId, setOwnerId] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (target) {
      setName(target.name);
      setRole(target.role);
      setOwnerId(target.ownerId ?? "");
    }
  }, [target]);

  const submit = async () => {
    if (!target || !name.trim()) {
      toast.error("Le nom est requis.");
      return;
    }
    setBusy(true);
    try {
      await apiPatch(`/api/users/${target.id}`, {
        name: name.trim(),
        role,
        ownerId: role === "OWNER" ? ownerId || undefined : undefined,
      });
      onOpenChange(false);
      onSaved();
      toast.success("Utilisateur mis à jour");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Mise à jour impossible");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-[22px] font-medium">Modifier l'utilisateur</DialogTitle>
          <DialogDescription>{target?.email}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Nom" required>
            <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Rôle" required>
              <select value={role} onChange={(e) => setRole(e.target.value)} className={inputCls} aria-label="Rôle de l'utilisateur">
                {Object.entries(USER_ROLES).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
            {role === "OWNER" && (
              <Field label="Propriétaire lié" hint="Cloisonne le compte sur ses biens">
                <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className={inputCls} aria-label="Propriétaire lié">
                  <option value="">— Aucun —</option>
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              </Field>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Annuler</Button>
          <Button onClick={submit} disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UserPasswordDialog({
  target,
  onOpenChange,
  onSaved,
}: {
  target: UserAdminItem | null;
  onOpenChange: (v: boolean) => void;
  onSaved: () => void;
}) {
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (target) setPassword("");
  }, [target]);

  const submit = async () => {
    if (!target) return;
    if (password.length < 6) {
      toast.error("Le mot de passe doit contenir au moins 6 caractères.");
      return;
    }
    setBusy(true);
    try {
      await apiPatch(`/api/users/${target.id}`, { password });
      onOpenChange(false);
      setPassword("");
      onSaved();
      toast.success(`Mot de passe de ${target.name} réinitialisé`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Réinitialisation impossible");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!target} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-display text-[22px] font-medium">Réinitialiser le mot de passe</DialogTitle>
          <DialogDescription>
            {target ? `${target.name} — ${target.email}` : ""} devra utiliser ce nouveau mot de passe à sa prochaine connexion.
          </DialogDescription>
        </DialogHeader>
        <Field label="Nouveau mot de passe" required hint="6 caractères minimum">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputCls}
            autoComplete="new-password"
          />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Annuler</Button>
          <Button onClick={submit} disabled={busy}>{busy ? "Réinitialisation…" : "Réinitialiser"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ————— Onglet Journal d'audit ————— */
const AUDIT_ACTIONS: { value: string; label: string }[] = [
  { value: "CREATE", label: "Création" },
  { value: "UPDATE", label: "Modification" },
  { value: "DELETE", label: "Suppression" },
  { value: "LOGIN", label: "Connexion" },
  { value: "LOGOUT", label: "Déconnexion" },
  { value: "PAYMENT", label: "Encaissement" },
  { value: "STATUS", label: "Changement de statut" },
  { value: "EXPORT", label: "Export" },
  { value: "LOCK", label: "Verrouillage de période" },
  { value: "IA", label: "Assistant IA" },
];

const AUDIT_ENTITIES = [
  "Agency", "Account", "Charge", "Cost", "Doc", "Due", "Invoice",
  "Lease", "Owner", "Payment", "Property", "Sale", "Tenant", "Tx", "User",
];

const AUDIT_PAGE_SIZE = 20;

function AuditTab() {
  const [page, setPage] = React.useState(1);
  const [action, setAction] = React.useState("");
  const [entity, setEntity] = React.useState("");

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ["audit", page, action, entity],
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), pageSize: String(AUDIT_PAGE_SIZE) });
      if (action) qs.set("action", action);
      if (entity) qs.set("entity", entity);
      return apiGet<{ logs: AuditLogItem[]; total: number; page: number; pageSize: number }>(
        `/api/audit?${qs.toString()}`
      );
    },
    placeholderData: keepPreviousData,
  });

  const logs = data?.logs ?? [];
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));

  const columns: Column<AuditLogItem>[] = [
    {
      key: "at",
      label: "Date",
      sortValue: (l) => l.at,
      render: (l) => <span className="tnum whitespace-nowrap text-muted-foreground">{fmtDateTime(l.at)}</span>,
    },
    {
      key: "userName",
      label: "Utilisateur",
      sortValue: (l) => l.userName ?? "",
      render: (l) => <span className="font-medium">{l.userName ?? "—"}</span>,
    },
    {
      key: "action",
      label: "Action",
      sortValue: (l) => l.action,
      render: (l) => (
        <StatusBadge label={label(Object.fromEntries(AUDIT_ACTIONS.map((a) => [a.value, a.label])), l.action)} tone="neutral" />
      ),
    },
    {
      key: "entity",
      label: "Entité",
      sortValue: (l) => l.entity,
      hideBelow: "sm",
      render: (l) => <span className="text-muted-foreground">{l.entity}</span>,
    },
    {
      key: "label",
      label: "Détail",
      sortValue: (l) => l.label ?? "",
      render: (l) => (
        <span
          className="block max-w-[320px] truncate"
          title={[l.entityId, l.details].filter(Boolean).join(" — ") || undefined}
        >
          {l.label ?? "—"}
        </span>
      ),
    },
  ];

  return (
    <SectionCard
      title="Journal d'audit"
      subtitle="Traçabilité des écritures, connexions et exports — en ajout seul"
      bodyClassName="p-4"
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setPage(1);
          }}
          className="h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:border-primary/60 focus-visible:outline-none"
          aria-label="Filtrer par action"
        >
          <option value="">Toutes les actions</option>
          {AUDIT_ACTIONS.map((a) => (
            <option key={a.value} value={a.value}>{a.label}</option>
          ))}
        </select>
        <select
          value={entity}
          onChange={(e) => {
            setEntity(e.target.value);
            setPage(1);
          }}
          className="h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:border-primary/60 focus-visible:outline-none"
          aria-label="Filtrer par entité"
        >
          <option value="">Toutes les entités</option>
          {AUDIT_ENTITIES.map((en) => (
            <option key={en} value={en}>{en}</option>
          ))}
        </select>
      </div>

      <div className="max-h-[480px] overflow-y-auto">
        <DataTable
          rows={logs}
          getId={(l) => l.id}
          loading={isLoading}
          emptyIcon={ScrollText}
          emptyTitle="Aucune entrée"
          emptyHint="Aucun événement enregistré pour ces filtres."
          columns={columns}
          initialSort={{ key: "at", dir: "desc" }}
          pageSize={AUDIT_PAGE_SIZE}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-muted-foreground">
        <span>
          {total} entrée{total > 1 ? "s" : ""} — page {page} / {pageCount}
        </span>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1 || isFetching}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            Précédent
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= pageCount || isFetching}
            onClick={() => setPage((p) => p + 1)}
          >
            Suivant
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}

/* ————— Onglet Taxes ————— */
function TaxesTab({ taxes, loading, isAdmin }: { taxes: TaxItem[]; loading?: boolean; isAdmin: boolean }) {
  const invalidate = useInvalidateSettings();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState<string | null>(null);

  const remove = async (t: TaxItem) => {
    if (!confirm(`Supprimer la taxe « ${t.name} » ?`)) return;
    setDeleting(t.id);
    try {
      await apiDelete(`/api/settings?kind=tax&id=${t.id}`);
      invalidate();
      toast.success("Taxe supprimée");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Suppression impossible");
    } finally {
      setDeleting(null);
    }
  };

  return (
    <SectionCard
      title="Taxes et contributions"
      subtitle="Appliquées automatiquement au calcul des documents"
      bodyClassName="p-0"
      actions={
        isAdmin ? (
          <Button size="sm" variant="outline" onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" /> Nouvelle taxe
          </Button>
        ) : undefined
      }
    >
      {loading ? (
        <div className="p-5"><div className="lux-skeleton h-24 rounded-md bg-secondary" /></div>
      ) : taxes.length === 0 ? (
        <EmptyState
          icon={Percent}
          title="Aucune taxe"
          hint="Créez une taxe (ex. TVA 18 %) pour l'appliquer aux quittances et factures."
          action={
            isAdmin ? (
              <Button variant="outline" onClick={() => setCreateOpen(true)}>
                <Plus className="size-4" /> Nouvelle taxe
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="border-b bg-secondary/70 text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                <th className="px-5 py-2.5 text-left">Nom</th>
                <th className="px-5 py-2.5 text-right">Taux</th>
                <th className="hidden px-5 py-2.5 text-left sm:table-cell">Base</th>
                <th className="px-5 py-2.5 text-center">Active</th>
                <th className="px-5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {taxes.map((t) => (
                <tr key={t.id} className="transition-colors hover:bg-secondary/40">
                  <td className="px-5 py-3 font-medium">{t.name}</td>
                  <td className="tnum px-5 py-3 text-right">{t.rate} %</td>
                  <td className="hidden px-5 py-3 sm:table-cell">
                    {t.appliesTo === "RENT" ? "Loyers" : t.appliesTo === "CHARGES" ? "Charges" : "Loyers et charges"}
                  </td>
                  <td className="px-5 py-3 text-center">
                    <Switch checked={t.active} disabled aria-label={`Taxe ${t.active ? "active" : "inactive"}`} />
                  </td>
                  <td className="px-5 py-3 text-right">
                    {isAdmin && (
                      <button
                        onClick={() => remove(t)}
                        disabled={deleting === t.id}
                        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                        aria-label={`Supprimer la taxe ${t.name}`}
                        title="Supprimer"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t px-5 py-3 text-[12.5px] text-muted-foreground">
        Les taxes actives s'appliquent aux prochaines quittances et factures — l'état actif se définit
        à la création.
      </p>

      <CreateTaxDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={invalidate} />
    </SectionCard>
  );
}

function CreateTaxDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  const [name, setName] = React.useState("");
  const [rate, setRate] = React.useState("");
  const [appliesTo, setAppliesTo] = React.useState("RENT");
  const [active, setActive] = React.useState(true);
  const [busy, setBusy] = React.useState(false);

  const submit = async () => {
    if (!name.trim() || !Number(rate)) {
      toast.error("Renseignez un nom et un taux supérieur à zéro.");
      return;
    }
    setBusy(true);
    try {
      await apiPost("/api/settings", {
        kind: "tax", name: name.trim(), rate: Number(rate.replace(",", ".")), appliesTo, active,
      });
      onOpenChange(false);
      setName(""); setRate(""); setAppliesTo("RENT"); setActive(true);
      onCreated();
      toast.success("Taxe créée");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Création impossible");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-[22px] font-medium">Nouvelle taxe</DialogTitle>
          <DialogDescription>Elle sera appliquée aux prochains documents émis.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Nom" required>
            <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="TVA" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Taux (%)" required>
              <input value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" className={inputCls} placeholder="18" />
            </Field>
            <Field label="Base d'application">
              <select value={appliesTo} onChange={(e) => setAppliesTo(e.target.value)} className={inputCls} aria-label="Base d'application">
                <option value="RENT">Loyers</option>
                <option value="CHARGES">Charges</option>
                <option value="ALL">Loyers et charges</option>
              </select>
            </Field>
          </div>
          <label className="flex items-center justify-between rounded-md border px-3.5 py-2.5">
            <span className="text-[13px] font-medium">Taxe active dès sa création</span>
            <Switch checked={active} onCheckedChange={setActive} aria-label="Taxe active" />
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Annuler</Button>
          <Button onClick={submit} disabled={busy}>{busy ? "Création…" : "Créer la taxe"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ————— Onglet Devises ————— */
function FxTab({ fxRates, loading, isAdmin }: { fxRates: FxItem[]; loading?: boolean; isAdmin: boolean }) {
  const invalidate = useInvalidateSettings();
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingCode, setEditingCode] = React.useState<string | null>(null);
  const [code, setCode] = React.useState("");
  const [rate, setRate] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [deleting, setDeleting] = React.useState<string | null>(null);

  const openDialog = (fx?: FxItem) => {
    setEditingCode(fx?.code ?? null);
    setCode(fx?.code ?? "");
    setRate(fx ? String(fx.rate) : "");
    setDialogOpen(true);
  };

  const submit = async () => {
    if (!code.trim() || !Number(rate)) {
      toast.error("Renseignez un code devise (3 lettres) et un taux.");
      return;
    }
    setBusy(true);
    try {
      await apiPost("/api/settings", {
        kind: "fx",
        code: code.trim().toUpperCase(),
        rate: Number(rate.replace(",", ".")),
      });
      setDialogOpen(false);
      invalidate();
      toast.success(editingCode ? `Taux ${code.toUpperCase()} mis à jour` : "Devise ajoutée");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Enregistrement impossible");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (fx: FxItem) => {
    if (!confirm(`Supprimer le taux de change ${fx.code} ?`)) return;
    setDeleting(fx.id);
    try {
      await apiDelete(`/api/settings?kind=fx&id=${fx.id}`);
      invalidate();
      toast.success("Devise supprimée");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Suppression impossible");
    } finally {
      setDeleting(null);
    }
  };

  return (
    <SectionCard
      title="Devises et taux de change"
      subtitle="Taux indicatifs convertis vers le franc guinéen"
      bodyClassName="p-0"
      actions={
        isAdmin ? (
          <Button size="sm" variant="outline" onClick={() => openDialog()}>
            <Plus className="size-4" /> Ajouter une devise
          </Button>
        ) : undefined
      }
    >
      {loading ? (
        <div className="p-5"><div className="lux-skeleton h-24 rounded-md bg-secondary" /></div>
      ) : fxRates.length === 0 ? (
        <EmptyState
          icon={Coins}
          title="Aucune devise"
          hint="Ajoutez un taux (ex. USD 8 600) pour aider à la conversion des loyers."
          action={
            isAdmin ? (
              <Button variant="outline" onClick={() => openDialog()}>
                <Plus className="size-4" /> Ajouter une devise
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="border-b bg-secondary/70 text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">
                <th className="px-5 py-2.5 text-left">Code</th>
                <th className="px-5 py-2.5 text-right">Taux vers GNF</th>
                <th className="hidden px-5 py-2.5 text-right sm:table-cell">Mise à jour</th>
                <th className="px-5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {fxRates.map((fx) => (
                <tr key={fx.id} className="transition-colors hover:bg-secondary/40">
                  <td className="px-5 py-3 font-medium tracking-wide">{fx.code}</td>
                  <td className="tnum px-5 py-3 text-right">1 {fx.code} = {fmtMoney(fx.rate)}</td>
                  <td className="hidden px-5 py-3 text-right tnum text-muted-foreground sm:table-cell">
                    {fmtDate(fx.updatedAt)}
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex items-center justify-end gap-1">
                      {isAdmin && (
                        <Button size="sm" variant="ghost" className="h-8 px-2.5 text-[12.5px]" onClick={() => openDialog(fx)}>
                          Modifier
                        </Button>
                      )}
                      {isAdmin && (
                        <button
                          onClick={() => remove(fx)}
                          disabled={deleting === fx.id}
                          className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                          aria-label={`Supprimer la devise ${fx.code}`}
                          title="Supprimer"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t px-5 py-3 text-[12.5px] text-muted-foreground">
        Devise de référence : GNF — sans décimales. Saisir un code existant met simplement son taux à jour.
      </p>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-display text-[22px] font-medium">
              {editingCode ? `Taux ${editingCode}` : "Nouvelle devise"}
            </DialogTitle>
            <DialogDescription>
              Combien vaut 1 unité de cette devise, en francs guinéens ?
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Code devise" required hint="3 lettres (USD, EUR…)">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 3))}
                disabled={!!editingCode}
                className={inputCls}
                placeholder="USD"
              />
            </Field>
            <Field label="Taux vers GNF" required>
              <input value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" className={inputCls} placeholder="8 600" />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={busy}>Annuler</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SectionCard>
  );
}

/* ————— Onglet Comptes ————— */
function AccountsTab({ accounts, loading, isAdmin }: { accounts: AccountItem[]; loading?: boolean; isAdmin: boolean }) {
  const invalidate = useInvalidateSettings();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState<string | null>(null);

  const remove = async (a: AccountItem) => {
    if (!confirm(`Supprimer le compte « ${a.name} » ?`)) return;
    setDeleting(a.id);
    try {
      await apiDelete(`/api/settings?kind=account&id=${a.id}`);
      invalidate();
      toast.success("Compte supprimé");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Suppression impossible");
    } finally {
      setDeleting(null);
    }
  };

  const total = accounts.reduce((s, a) => s + a.balance, 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {loading ? (
          Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="lux-skeleton h-32 rounded-[14px] bg-secondary" />
          ))
        ) : accounts.length === 0 ? (
          <div className="sm:col-span-2 xl:col-span-3">
            <SectionCard>
              <EmptyState
                icon={Wallet}
                title="Aucun compte"
                hint="Créez une caisse ou un compte bancaire pour suivre la trésorerie."
                action={
                  isAdmin ? (
                    <Button variant="outline" onClick={() => setCreateOpen(true)}>
                      <Plus className="size-4" /> Nouveau compte
                    </Button>
                  ) : undefined
                }
              />
            </SectionCard>
          </div>
        ) : (
          accounts.map((a) => {
            const Icon = a.type === "BANK" ? Landmark : Wallet;
            return (
              <SectionCard key={a.id} bodyClassName="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="flex size-10 items-center justify-center rounded-[9px] bg-primary/10">
                      <Icon className="size-4.5 text-primary" />
                    </span>
                    <div>
                      <p className="text-[14.5px] font-medium leading-tight">{a.name}</p>
                      <p className="text-[12px] text-muted-foreground">{label(ACCOUNT_TYPES, a.type)}</p>
                    </div>
                  </div>
                  {isAdmin && (
                    <button
                      onClick={() => remove(a)}
                      disabled={deleting === a.id}
                      className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                      aria-label={`Supprimer le compte ${a.name}`}
                      title="Supprimer"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
                <div className="mt-4 border-t pt-3">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">Solde</p>
                  <p className="font-display text-[24px] font-medium leading-tight tnum">
                    <Money value={a.balance} />
                  </p>
                </div>
              </SectionCard>
            );
          })
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border bg-card px-5 py-3.5">
        <p className="text-[13px] text-muted-foreground">
          {accounts.length} compte{accounts.length > 1 ? "s" : ""} de trésorerie
        </p>
        <div className="flex items-center gap-3">
          <span className="text-[13px] text-muted-foreground">Solde total :</span>
          <Money value={total} className="text-[14px] font-medium" />
          {isAdmin && (
            <Button size="sm" variant="outline" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" /> Nouveau compte
            </Button>
          )}
        </div>
      </div>

      <CreateAccountDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={invalidate} />
    </div>
  );
}

function CreateAccountDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  const [name, setName] = React.useState("");
  const [type, setType] = React.useState("CASH");
  const [balance, setBalance] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const submit = async () => {
    if (!name.trim()) {
      toast.error("Le nom du compte est requis.");
      return;
    }
    setBusy(true);
    try {
      await apiPost("/api/settings", {
        kind: "account",
        name: name.trim(),
        type,
        balance: balance.trim() ? Number(balance.replace(",", ".").replace(/\s/g, "")) : 0,
      });
      onOpenChange(false);
      setName(""); setType("CASH"); setBalance("");
      onCreated();
      toast.success("Compte créé");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Création impossible");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="font-display text-[22px] font-medium">Nouveau compte</DialogTitle>
          <DialogDescription>Caisse, banque ou wallet mobile money de l'agence.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Nom" required>
            <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="Caisse principale" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type">
              <select value={type} onChange={(e) => setType(e.target.value)} className={inputCls} aria-label="Type de compte">
                {Object.entries(ACCOUNT_TYPES).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
            <Field label="Solde initial (GNF)">
              <input value={balance} onChange={(e) => setBalance(e.target.value)} inputMode="decimal" className={inputCls} placeholder="0" />
            </Field>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Annuler</Button>
          <Button onClick={submit} disabled={busy}>{busy ? "Création…" : "Créer le compte"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ————— Onglet Application : version installée + canal de mises à jour —————
type AppInfoData = {
  version: string;
  edition: string;
  agencyName: string | null;
  lastCheck: {
    checkedAt: string;
    latest?: string;
    updateAvailable: boolean;
    notes?: string;
    error?: string;
  } | null;
  pending: { version: string; downloadedAt: string; restartRequested: boolean } | null;
};

function AppTab({ isAdmin }: { isAdmin: boolean }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["app-info"],
    queryFn: () => apiGet<AppInfoData>("/api/app/info"),
    refetchInterval: 30_000,
  });

  const [checking, setChecking] = React.useState(false);
  const [downloading, setDownloading] = React.useState(false);
  const [restarting, setRestarting] = React.useState(false);

  const check = async () => {
    setChecking(true);
    try {
      const r = await apiPost<{ updateAvailable: boolean; latest?: string; notes?: string; error?: string }>(
        "/api/app/check"
      );
      if (r.error) toast.info(r.error);
      else if (r.updateAvailable) toast.success(`Nouvelle version ${r.latest} disponible`);
      else toast.success("Application à jour");
      await qc.invalidateQueries({ queryKey: ["app-info"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Vérification impossible");
    } finally {
      setChecking(false);
    }
  };

  const download = async () => {
    setDownloading(true);
    try {
      const r = await apiPost<{ ok: boolean; version?: string; error?: string }>("/api/app/update/download");
      if (r.ok) {
        toast.success(`Version ${r.version} téléchargée — redémarrez pour appliquer`);
        await qc.invalidateQueries({ queryKey: ["app-info"] });
      } else {
        toast.error(r.error ?? "Téléchargement impossible");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Téléchargement impossible");
    } finally {
      setDownloading(false);
    }
  };

  const restart = async () => {
    if (!confirm("Redémarrer maintenant pour appliquer la mise à jour ?")) return;
    setRestarting(true);
    try {
      await apiPost<{ ok: boolean }>("/api/app/update/restart");
      toast.success("Mise à jour en cours — l'application va se relancer automatiquement…");
      // Le serveur s'arrête puis le lanceur relance : on tente de recharger
      // après un délai suffisant pour le swap + redémarrage.
      let attempts = 0;
      const poll = setInterval(async () => {
        attempts++;
        try {
          const res = await fetch("/api/bootstrap", { cache: "no-store" });
          if (res.ok && attempts > 3) {
            clearInterval(poll);
            window.location.reload();
          }
          if (attempts > 60) clearInterval(poll);
        } catch {
          /* serveur en cours de relance */
        }
      }, 3000);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Redémarrage impossible");
      setRestarting(false);
    }
  };

  const info = data;
  const pending = info?.pending;
  const available = info?.lastCheck?.updateAvailable && info.lastCheck.latest;

  return (
    <div className="space-y-4">
      <SectionCard
        title="Application installée"
        subtitle="Édition Bureau — données stockées localement sur cet ordinateur"
        bodyClassName="p-5"
        actions={
          <Button size="sm" variant="outline" onClick={check} disabled={checking}>
            <RefreshCw className={"size-3.5" + (checking ? " animate-spin" : "")} /> Vérifier les mises à jour
          </Button>
        }
      >
        {isLoading ? (
          <div className="lux-skeleton h-16 rounded-md bg-secondary" />
        ) : (
          <div className="flex flex-wrap items-center gap-x-10 gap-y-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Version</p>
              <p className="font-display text-[26px] font-medium leading-tight tnum">{info?.version ?? "—"}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Édition</p>
              <p className="text-[14px] font-medium capitalize">{info?.edition ?? "—"}</p>
            </div>
            <div className="min-w-[220px]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Dernière vérification</p>
              <p className="text-[13.5px] text-muted-foreground">
                {info?.lastCheck ? fmtDateTime(info.lastCheck.checkedAt) : "Jamais"}
              </p>
            </div>
            {info?.lastCheck?.error && (
              <p className="w-full rounded-md border bg-secondary/50 px-3 py-2 text-[12.5px] text-muted-foreground">
                <Info className="mr-1.5 inline size-3.5 text-primary" />
                {info.lastCheck.error}
              </p>
            )}
          </div>
        )}
      </SectionCard>

      {pending && (
        <SectionCard
          title={`Mise à jour ${pending.version} prête`}
          subtitle={`Téléchargée le ${fmtDateTime(pending.downloadedAt)}`}
          bodyClassName="p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-[13.5px]">
              <CheckCircle2 className="size-4 text-success" />
              Redémarrez l'application pour installer cette version.
            </p>
            {isAdmin && (
              <Button onClick={restart} disabled={restarting}>
                <Rocket className="size-4" /> {restarting ? "Redémarrage…" : "Redémarrer et appliquer"}
              </Button>
            )}
          </div>
        </SectionCard>
      )}

      {available && !pending && (
        <SectionCard
          title={`Nouvelle version ${info?.lastCheck?.latest} disponible`}
          bodyClassName="p-5"
        >
          {info?.lastCheck?.notes && (
            <p className="whitespace-pre-line rounded-md border bg-secondary/40 px-3.5 py-2.5 text-[13px] leading-relaxed text-muted-foreground">
              {info.lastCheck.notes}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-muted-foreground">
              Téléchargez la mise à jour, puis redémarrez pour l'appliquer. Vos données locales ne sont pas touchées.
            </p>
            {isAdmin ? (
              <Button onClick={download} disabled={downloading}>
                <Download className={"size-4" + (downloading ? " animate-pulse" : "")} />
                {downloading ? "Téléchargement…" : "Télécharger et préparer"}
              </Button>
            ) : (
              <span className="text-[12px] text-muted-foreground">Téléchargement réservé aux administrateurs.</span>
            )}
          </div>
        </SectionCard>
      )}

      {!available && !pending && info?.lastCheck && !info.lastCheck.error && (
        <p className="rounded-md border bg-secondary/40 px-4 py-3 text-[13px] text-muted-foreground">
          <CheckCircle2 className="mr-1.5 inline size-3.5 text-success" />
          L'application est à jour (dernière version connue : {info.lastCheck.latest ?? info.version}).
        </p>
      )}

      {isAdmin && <RollbackCard currentVersion={info?.version ?? ""} onPrepared={() => qc.invalidateQueries({ queryKey: ["app-info"] })} />}

      <p className="px-1 text-[12px] leading-relaxed text-muted-foreground">
        Les mises à jour sont publiées par votre éditeur et ne modifient jamais vos données : la base reste
        stockée localement (<span className="font-mono text-[11px]">%APPDATA%\Domaine\data</span>) et son schéma
        est mis à niveau automatiquement au redémarrage.
      </p>
    </div>
  );
}

// ————— Rollback : retour à une version archivée (admin) —————
type RollbackEntry = { version: string; sha256: string; file: string; archivedAt?: string };

function RollbackCard({
  currentVersion,
  onPrepared,
}: {
  currentVersion: string;
  onPrepared: () => void;
}) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ["app-archives"],
    queryFn: () => apiGet<{ archives: RollbackEntry[] }>("/api/app/update/archives"),
  });
  const archives = (data?.archives ?? []).filter((a) => a.version !== currentVersion);

  const rollback = async (version: string) => {
    if (!confirm(`Revenir à la version ${version} ? L'application redémarrera, vos données ne sont pas touchées.`)) return;
    setBusy(version);
    try {
      await apiPost<{ ok: boolean }>("/api/app/update/rollback", { version });
      toast.success(`Retour à ${version} préparé — redémarrez pour appliquer.`);
      onPrepared();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Rollback impossible");
    } finally {
      setBusy(null);
    }
  };

  return (
    <SectionCard
      title="Versions archivées (rollback)"
      subtitle="Retour possible vers toute version précédemment installée par mise à jour"
      bodyClassName="p-5"
    >
      {isLoading ? (
        <div className="lux-skeleton h-10 rounded-md bg-secondary" />
      ) : archives.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          Aucune version archivée pour le moment — les archives se créent à chaque mise à jour appliquée.
        </p>
      ) : (
        <ul className="space-y-2">
          {archives.map((a) => (
            <li key={a.version} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-secondary/30 px-3.5 py-2.5">
              <span className="text-[13.5px]">
                <span className="font-mono tnum">v{a.version}</span>
                {a.archivedAt && (
                  <span className="ml-2 text-[12px] text-muted-foreground">archivée le {fmtDateTime(a.archivedAt)}</span>
                )}
              </span>
              <Button size="sm" variant="outline" onClick={() => rollback(a.version)} disabled={busy === a.version}>
                {busy === a.version ? "Préparation…" : "Revenir à cette version"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[11.5px] text-muted-foreground">
        Le schéma de la base est conservé lors d'un rollback (migrations strictement additives) — aucune donnée n'est altérée.
      </p>
    </SectionCard>
  );
}
