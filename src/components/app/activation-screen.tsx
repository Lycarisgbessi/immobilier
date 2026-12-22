"use client";

// ————— Écran d'activation de licence (édition Bureau) —————
// Affiché à la place de toute l'application lorsque la licence manque,
// est révoquée ou dépasse la tolérance hors-ligne. Contacte l'éditeur
// (internet requis pour ce seul écran), vérifie la signature et débloque.
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { Field, inputCls } from "@/components/app/ui/bits";
import { KeyRound, Loader2, ShieldCheck } from "lucide-react";

export function ActivationScreen({
  error,
  onActivated,
}: {
  error?: string;
  onActivated: () => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = React.useState({
    key: "",
    agencyName: "",
    contactName: "",
    contactPhone: "",
    contactEmail: "",
  });
  const [busy, setBusy] = React.useState(false);
  const [vendorInfo, setVendorInfo] = React.useState<{ vendorConfigured?: boolean; graceDays?: number } | null>(null);

  React.useEffect(() => {
    apiGet<{ vendorConfigured?: boolean; graceDays?: number }>("/api/app/license")
      .then(setVendorInfo)
      .catch(() => {});
  }, []);

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function activate(e: React.FormEvent) {
    e.preventDefault();
    if (!form.key.trim() || !form.agencyName.trim()) {
      toast.error("Clé de licence et nom de l'agence sont requis.");
      return;
    }
    setBusy(true);
    try {
      const r = await apiPost<{ ok: boolean; error?: string }>("/api/app/license", {
        key: form.key.trim(),
        agencyName: form.agencyName.trim(),
        contactName: form.contactName.trim() || undefined,
        contactPhone: form.contactPhone.trim() || undefined,
        contactEmail: form.contactEmail.trim() || undefined,
      });
      if (r.ok) {
        toast.success("Licence activée — bienvenue dans Domaine.");
        await qc.invalidateQueries({ queryKey: ["license-status"] });
        onActivated();
      } else {
        toast.error(r.error ?? "Activation refusée");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Activation impossible");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-[520px] space-y-5">
        <div className="flex flex-col items-center gap-2 text-center">
          <span className="flex size-12 items-center justify-center rounded-[14px] bg-primary/10">
            <ShieldCheck className="size-6 text-primary" />
          </span>
          <h1 className="font-display text-[26px] font-medium">Activer votre licence</h1>
          <p className="max-w-[420px] text-[13.5px] leading-relaxed text-muted-foreground">
            {error ?? "Saisissez la clé de licence fournie par votre éditeur pour démarrer l'application."}
          </p>
        </div>

        <form onSubmit={activate} className="space-y-4 rounded-[14px] border bg-card p-6 shadow-sm">
          <Field label="Clé de licence" required hint="Format DOM-XXXX-XXXX-XXXX">
            <input
              value={form.key}
              onChange={set("key")}
              className={`${inputCls} font-mono tracking-[0.12em] uppercase`}
              placeholder="DOM-XXXX-XXXX-XXXX"
              autoComplete="off"
              autoFocus
            />
          </Field>
          <Field label="Nom de l'agence" required>
            <input value={form.agencyName} onChange={set("agencyName")} className={inputCls} placeholder="Ex. Immobilière Kagna & Associés" />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Personne de contact">
              <input value={form.contactName} onChange={set("contactName")} className={inputCls} placeholder="Nom et prénom" />
            </Field>
            <Field label="Téléphone">
              <input value={form.contactPhone} onChange={set("contactPhone")} className={inputCls} placeholder="+224 …" />
            </Field>
          </div>
          <Field label="E-mail">
            <input value={form.contactEmail} onChange={set("contactEmail")} className={inputCls} type="email" placeholder="contact@agence.gn" />
          </Field>

          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
            {busy ? "Activation en cours…" : "Activer la licence"}
          </Button>
          <p className="text-center text-[12px] leading-relaxed text-muted-foreground">
            {vendorInfo?.vendorConfigured === false
              ? "Serveur de l'éditeur non configuré sur cette installation — contactez votre éditeur."
              : "Connexion à l'éditeur requise pour cette étape uniquement. Ensuite, l'application fonctionne 100 % hors ligne."}
            {typeof vendorInfo?.graceDays === "number" &&
              ` Tolérance hors-ligne : ${vendorInfo.graceDays} jours.`}
          </p>
        </form>
      </div>
    </div>
  );
}
