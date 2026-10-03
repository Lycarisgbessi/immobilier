"use client";

// ————— Assistant de création d'un bien — pas à pas, chaque étape ignorable —————
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiPatch } from "@/lib/client";
import type { Owner, PropertyItem, DocItem } from "@/lib/types";
import { PageHeader, Field, inputCls, ProgressLux } from "@/components/app/ui/bits";
import { PROPERTY_TYPES, ACQUISITION_MODES, PROPERTY_PURPOSE, DOC_CATEGORIES } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { toInputDate } from "@/lib/format";
import { Check, ChevronRight, Building2 } from "lucide-react";
import { cn } from "@/lib/utils";

const STEPS = ["Informations", "Documents", "Coûts", "Finalité"] as const;

export function PropertyCreateWizard({ onDone }: { onDone: (id: string) => void }) {
  const [step, setStep] = React.useState(0);
  const [createdId, setCreatedId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const { data: ownersData } = useQuery({
    queryKey: ["owners"],
    queryFn: () => apiGet<{ owners: Owner[] }>("/api/owners"),
  });

  // Étape 1
  const [info, setInfo] = React.useState({
    name: "", type: "VILLA", address: "", city: "", areaSqm: "", rooms: "",
    acquisitionMode: "", description: "", ownerId: "",
  });
  const setI = (k: string, v: string) => setInfo((f) => ({ ...f, [k]: v }));

  // Étape 2 (documents simplifiés : nom + catégorie)
  const [docs, setDocs] = React.useState<{ name: string; category: string }[]>([]);
  const [docDraft, setDocDraft] = React.useState({ name: "", category: "TITLE_DEED" });

  // Étape 3 (coût initial)
  const [cost, setCost] = React.useState({ label: "", amount: "", date: toInputDate(new Date()), category: "PURCHASE" });

  // Étape 4
  const [finality, setFinality] = React.useState({ purpose: "RENTAL", status: "AVAILABLE", targetRent: "" });

  async function ensureCreated(): Promise<string | null> {
    if (createdId) return createdId;
    if (!info.name.trim()) {
      toast.error("Le nom du bien est requis.");
      setStep(0);
      return null;
    }
    setBusy(true);
    try {
      const res = await apiPost<{ id: string }>("/api/properties", {
        name: info.name.trim(),
        type: info.type,
        address: info.address || undefined,
        city: info.city || undefined,
        areaSqm: info.areaSqm ? Number(info.areaSqm) : undefined,
        rooms: info.rooms ? Number(info.rooms) : undefined,
        acquisitionMode: info.acquisitionMode || undefined,
        description: info.description || undefined,
        ownerId: info.ownerId || undefined,
        purpose: "PENDING",
        status: "ACQUIRING",
      });
      setCreatedId(res.id);
      return res.id;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur de création");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function next() {
    if (step === 0) {
      const id = await ensureCreated();
      if (!id) return;
    }
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  }

  async function saveDocuments() {
    const id = createdId;
    if (!id) return;
    for (const d of docs) {
      await apiPost("/api/docs", { propertyId: id, name: d.name, category: d.category });
    }
  }

  async function saveCost() {
    const id = createdId;
    if (!id) return;
    if (cost.label && cost.amount) {
      await apiPost("/api/costs", {
        propertyId: id, label: cost.label, amount: Number(cost.amount),
        date: cost.date, category: cost.category,
      });
    }
  }

  async function saveFinality() {
    const id = createdId;
    if (!id) return;
    await apiPatch(`/api/properties/${id}`, {
      purpose: finality.purpose,
      status: finality.status,
      targetRent: finality.targetRent ? Number(finality.targetRent) : null,
    });
  }

  async function finish() {
    setBusy(true);
    try {
      const id = await ensureCreated();
      if (!id) return;
      await saveDocuments();
      await saveCost();
      await saveFinality();
      toast.success("Bien créé — dossier complété au fil de l'eau");
      onDone(id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  async function skipAll() {
    const id = await ensureCreated();
    if (id) {
      toast.success("Bien créé en brouillon — complétez plus tard");
      onDone(id);
    }
  }

  const progress = createdId ? 60 : 15;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Nouveau bien"
        subtitle="Le strict minimum suffit — complétez le reste plus tard, jamais bloquant."
        breadcrumb={[{ label: "Biens", onClick: () => onDone("") }, { label: "Nouveau" }]}
        actions={
          <Button variant="ghost" onClick={skipAll} disabled={busy}>
            Enregistrer et terminer
          </Button>
        }
      />

      {/* Fil d'étapes */}
      <ol className="flex flex-wrap items-center gap-2">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <button
              onClick={() => i <= step && setStep(i)}
              className={cn(
                "flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-[13px] transition-colors",
                i === step
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : i < step
                    ? "border-success/30 bg-success/10 text-success"
                    : "border-border text-muted-foreground"
              )}
            >
              <span className="flex size-4 items-center justify-center rounded-full border text-[10px]">
                {i < step ? <Check className="size-2.5" /> : i + 1}
              </span>
              {s}
            </button>
            {i < STEPS.length - 1 && <ChevronRight className="size-3.5 text-muted-foreground/50" />}
          </li>
        ))}
      </ol>

      <div className="max-w-2xl rounded-[14px] border bg-card p-6">
        {step === 0 && (
          <div className="grid grid-cols-2 gap-4">
            <Field label="Nom / référence interne" required className="col-span-2">
              <input
                value={info.name}
                onChange={(e) => setI("name", e.target.value)}
                placeholder="Ex. Villa Riviera"
                className={inputCls}
                autoFocus
              />
            </Field>
            <Field label="Type" required>
              <select value={info.type} onChange={(e) => setI("type", e.target.value)} className={inputCls}>
                {Object.entries(PROPERTY_TYPES).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
            <Field label="Propriétaire" optional>
              <select value={info.ownerId} onChange={(e) => setI("ownerId", e.target.value)} className={inputCls}>
                <option value="">—</option>
                {ownersData?.owners.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Adresse" optional>
              <input value={info.address} onChange={(e) => setI("address", e.target.value)} className={inputCls} />
            </Field>
            <Field label="Ville" optional>
              <input value={info.city} onChange={(e) => setI("city", e.target.value)} className={inputCls} placeholder="Conakry" />
            </Field>
            <Field label="Superficie (m²)" optional>
              <input type="number" min="0" value={info.areaSqm} onChange={(e) => setI("areaSqm", e.target.value)} className={inputCls} />
            </Field>
            <Field label="Pièces" optional>
              <input type="number" min="0" value={info.rooms} onChange={(e) => setI("rooms", e.target.value)} className={inputCls} />
            </Field>
            <Field label="Mode d'acquisition" optional>
              <select value={info.acquisitionMode} onChange={(e) => setI("acquisitionMode", e.target.value)} className={inputCls}>
                <option value="">—</option>
                {Object.entries(ACQUISITION_MODES).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
            <Field label="Description" optional className="col-span-2">
              <textarea value={info.description} onChange={(e) => setI("description", e.target.value)} className={`${inputCls} h-20 py-2`} />
            </Field>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <p className="text-[13px] text-muted-foreground">
              Déposez les titres et actes — vous pourrez aussi les ajouter plus tard depuis la fiche du bien.
            </p>
            <div className="flex items-end gap-2">
              <Field label="Nom du document" className="flex-1">
                <input value={docDraft.name} onChange={(e) => setDocDraft((d) => ({ ...d, name: e.target.value }))} className={inputCls} />
              </Field>
              <Field label="Catégorie" className="w-44">
                <select value={docDraft.category} onChange={(e) => setDocDraft((d) => ({ ...d, category: e.target.value }))} className={inputCls}>
                  {Object.entries(DOC_CATEGORIES).map(([v, l]) => (
                    <option key={v} value={v}>{l}</option>
                  ))}
                </select>
              </Field>
              <Button
                variant="outline"
                onClick={() => {
                  if (!docDraft.name) {
                    toast.error("Indiquez un nom de document.");
                    return;
                  }
                  setDocs((d) => [...d, docDraft]);
                  setDocDraft({ name: "", category: "TITLE_DEED" });
                }}
              >
                Ajouter
              </Button>
            </div>
            {docs.length > 0 && (
              <ul className="divide-y rounded-md border">
                {docs.map((d, i) => (
                  <li key={i} className="flex items-center justify-between px-3 py-2 text-[13px]">
                    <span>{d.name}</span>
                    <span className="text-[12px] text-muted-foreground">
                      {DOC_CATEGORIES[d.category]} ·{" "}
                      <button className="text-destructive hover:underline" onClick={() => setDocs((arr) => arr.filter((_, j) => j !== i))}>
                        retirer
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="grid grid-cols-2 gap-4">
            <Field label="Premier coût — libellé" optional className="col-span-2">
              <input value={cost.label} onChange={(e) => setCost((c) => ({ ...c, label: e.target.value }))} placeholder="Ex. Prix d'achat" className={inputCls} />
            </Field>
            <Field label="Catégorie">
              <select value={cost.category} onChange={(e) => setCost((c) => ({ ...c, category: e.target.value }))} className={inputCls}>
                {Object.entries(COST_CATEGORIES_SHORT).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
            <Field label="Montant (GNF)" optional>
              <input type="number" min="0" value={cost.amount} onChange={(e) => setCost((c) => ({ ...c, amount: e.target.value }))} className={inputCls} />
            </Field>
            <Field label="Date" optional>
              <input type="date" value={cost.date} onChange={(e) => setCost((c) => ({ ...c, date: e.target.value }))} className={inputCls} />
            </Field>
            <p className="col-span-2 self-center text-[12.5px] text-muted-foreground">
              D'autres postes pourront être ajoutés depuis la fiche du bien — achat, notaire, construction, travaux…
            </p>
          </div>
        )}

        {step === 3 && (
          <div className="grid grid-cols-2 gap-4">
            <Field label="Finalité" required>
              <select value={finality.purpose} onChange={(e) => setFinality((f) => ({ ...f, purpose: e.target.value }))} className={inputCls}>
                {Object.entries(PROPERTY_PURPOSE).map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </Field>
            <Field label="Statut initial">
              <select value={finality.status} onChange={(e) => setFinality((f) => ({ ...f, status: e.target.value }))} className={inputCls}>
                <option value="AVAILABLE">Disponible</option>
                <option value="ACQUIRING">En acquisition</option>
                <option value="CONSTRUCTION">En construction</option>
                <option value="FOR_SALE">En vente</option>
                <option value="WORKS">En travaux</option>
              </select>
            </Field>
            {finality.purpose === "RENTAL" && (
              <Field label="Loyer cible (GNF)" optional className="col-span-2">
                <input type="number" min="0" value={finality.targetRent} onChange={(e) => setFinality((f) => ({ ...f, targetRent: e.target.value }))} className={inputCls} />
              </Field>
            )}
          </div>
        )}

        <div className="mt-6 flex items-center justify-between border-t pt-4">
          <Button variant="ghost" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0 || busy}>
            Retour
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={skipAll} disabled={busy}>
              Enregistrer et terminer
            </Button>
            {step < STEPS.length - 1 ? (
              <Button onClick={next} disabled={busy}>
                {step === 0 && !createdId ? "Créer et continuer" : "Continuer"}
              </Button>
            ) : (
              <Button onClick={finish} disabled={busy}>Terminer</Button>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-2xl">
        <div className="mb-1.5 flex items-center justify-between text-[12px] text-muted-foreground">
          <span>Indicateur « dossier complet »</span>
          <span>{progress} % minimum — évolue avec les informations ajoutées</span>
        </div>
        <ProgressLux value={progress / 100} />
      </div>
    </div>
  );
}

const COST_CATEGORIES_SHORT: Record<string, string> = {
  PURCHASE: "Prix d'achat",
  NOTARY: "Frais de notaire",
  CONSTRUCTION: "Construction",
  RENOVATION: "Travaux",
  OTHER: "Autres",
};
