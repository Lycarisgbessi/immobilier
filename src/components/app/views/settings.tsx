"use client";

// ————— Paramètres — agence, utilisateurs, taxes, devises, comptes —————
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiPut, apiDelete } from "@/lib/client";
import type { Agency, TaxItem, FxItem, AccountItem } from "@/lib/types";
import { USER_ROLES, ACCOUNT_TYPES, label } from "@/lib/constants";
import { fmtDate, fmtMoney } from "@/lib/format";
import { PageHeader, SectionCard, Money, Field, inputCls, EmptyState } from "@/components/app/ui/bits";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Building2, Landmark, Plus, Trash2, Users, Wallet, Percent, Coins } from "lucide-react";

type SettingsUser = { id: string; name: string; email: string; role: string; active: boolean; createdAt: string };
type SettingsData = {
  agency: Agency;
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

  return (
    <div className="space-y-5">
      <PageHeader
        title="Paramètres"
        subtitle="Identité de l'agence, utilisateurs et référentiels financiers"
      />

      <Tabs defaultValue="agency">
        <TabsList className="h-9 w-full justify-start gap-1 overflow-x-auto rounded-md border bg-card p-1 sm:w-auto">
          <TabsTrigger value="agency" className="gap-1.5 px-3 text-[12.5px]"><Building2 className="size-3.5" /> Agence</TabsTrigger>
          <TabsTrigger value="users" className="gap-1.5 px-3 text-[12.5px]"><Users className="size-3.5" /> Utilisateurs</TabsTrigger>
          <TabsTrigger value="taxes" className="gap-1.5 px-3 text-[12.5px]"><Percent className="size-3.5" /> Taxes</TabsTrigger>
          <TabsTrigger value="fx" className="gap-1.5 px-3 text-[12.5px]"><Coins className="size-3.5" /> Devises</TabsTrigger>
          <TabsTrigger value="accounts" className="gap-1.5 px-3 text-[12.5px]"><Wallet className="size-3.5" /> Comptes</TabsTrigger>
        </TabsList>

        <TabsContent value="agency" className="mt-4">
          {isLoading ? (
            <div className="lux-skeleton h-96 rounded-[14px] bg-secondary" />
          ) : (
            <AgencyTab agency={data?.agency} />
          )}
        </TabsContent>
        <TabsContent value="users" className="mt-4">
          <UsersTab users={data?.users ?? []} loading={isLoading} />
        </TabsContent>
        <TabsContent value="taxes" className="mt-4">
          <TaxesTab taxes={data?.taxes ?? []} loading={isLoading} />
        </TabsContent>
        <TabsContent value="fx" className="mt-4">
          <FxTab fxRates={data?.fxRates ?? []} loading={isLoading} />
        </TabsContent>
        <TabsContent value="accounts" className="mt-4">
          <AccountsTab accounts={data?.accounts ?? []} loading={isLoading} />
        </TabsContent>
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
function AgencyTab({ agency }: { agency?: Agency }) {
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

        <div className="mt-5 flex justify-end">
          <Button onClick={submit} disabled={busy}>
            {busy ? "Enregistrement…" : "Enregistrer"}
          </Button>
        </div>
      </SectionCard>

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
    </div>
  );
}

/* ————— Onglet Utilisateurs ————— */
function UsersTab({ users, loading }: { users: SettingsUser[]; loading?: boolean }) {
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
        La gestion fine des rôles et des habilitations arrive en phase 2.
      </p>
    </SectionCard>
  );
}

/* ————— Onglet Taxes ————— */
function TaxesTab({ taxes, loading }: { taxes: TaxItem[]; loading?: boolean }) {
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
        <Button size="sm" variant="outline" onClick={() => setCreateOpen(true)}>
          <Plus className="size-4" /> Nouvelle taxe
        </Button>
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
            <Button variant="outline" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" /> Nouvelle taxe
            </Button>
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
                    <button
                      onClick={() => remove(t)}
                      disabled={deleting === t.id}
                      className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                      aria-label={`Supprimer la taxe ${t.name}`}
                      title="Supprimer"
                    >
                      <Trash2 className="size-4" />
                    </button>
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
function FxTab({ fxRates, loading }: { fxRates: FxItem[]; loading?: boolean }) {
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
        <Button size="sm" variant="outline" onClick={() => openDialog()}>
          <Plus className="size-4" /> Ajouter une devise
        </Button>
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
            <Button variant="outline" onClick={() => openDialog()}>
              <Plus className="size-4" /> Ajouter une devise
            </Button>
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
                      <Button size="sm" variant="ghost" className="h-8 px-2.5 text-[12.5px]" onClick={() => openDialog(fx)}>
                        Modifier
                      </Button>
                      <button
                        onClick={() => remove(fx)}
                        disabled={deleting === fx.id}
                        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                        aria-label={`Supprimer la devise ${fx.code}`}
                        title="Supprimer"
                      >
                        <Trash2 className="size-4" />
                      </button>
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
function AccountsTab({ accounts, loading }: { accounts: AccountItem[]; loading?: boolean }) {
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
                  <Button variant="outline" onClick={() => setCreateOpen(true)}>
                    <Plus className="size-4" /> Nouveau compte
                  </Button>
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
                  <button
                    onClick={() => remove(a)}
                    disabled={deleting === a.id}
                    className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Supprimer le compte ${a.name}`}
                    title="Supprimer"
                  >
                    <Trash2 className="size-4" />
                  </button>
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
          <Button size="sm" variant="outline" onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" /> Nouveau compte
          </Button>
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
