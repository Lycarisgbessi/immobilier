"use client";

// ————— Dialogues partagés du module Biens —————
import * as React from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { apiPost } from "@/lib/client";
import { Field, inputCls } from "@/components/app/ui/bits";
import {
  COST_CATEGORIES, CHARGE_CATEGORIES, CHARGE_FREQUENCIES,
  DOC_CATEGORIES, PAYMENT_METHODS, PROPERTY_TYPES,
} from "@/lib/constants";
import { toInputDate } from "@/lib/format";
import { Upload, Landmark } from "lucide-react";

const MAX_INLINE = 1_100_000;

export function CostDialog({
  open, onClose, propertyId, onSaved,
}: {
  open: boolean; onClose: () => void; propertyId: string; onSaved: () => void;
}) {
  const [form, setForm] = React.useState({
    category: "PURCHASE", label: "", amount: "", date: toInputDate(new Date()), vendor: "", notes: "",
  });
  const [recordTx, setRecordTx] = React.useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const [busy, setBusy] = React.useState(false);

  async function save() {
    if (!form.label || !form.amount) {
      toast.error("Libellé et montant sont requis.");
      return;
    }
    setBusy(true);
    try {
      await apiPost("/api/costs", { ...form, amount: Number(form.amount), propertyId, recordTx });
      toast.success(recordTx ? "Coût enregistré — sortie de trésorerie créée" : "Coût enregistré (coût capitalisé)");
      onSaved();
      onClose();
      setForm({ category: "PURCHASE", label: "", amount: "", date: toInputDate(new Date()), vendor: "", notes: "" });
      setRecordTx(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Ajouter un coût</DialogTitle>
          <DialogDescription>Acquisition, construction, travaux — alimente le coût de revient.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Catégorie" required className="col-span-2">
            <select value={form.category} onChange={(e) => set("category", e.target.value)} className={inputCls}>
              {Object.entries(COST_CATEGORIES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="Libellé" required className="col-span-2">
            <input value={form.label} onChange={(e) => set("label", e.target.value)} className={inputCls} placeholder="Ex. Frais de notaire" />
          </Field>
          <Field label="Montant (GNF)" required>
            <input type="number" min="0" value={form.amount} onChange={(e) => set("amount", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Date" required>
            <input type="date" value={form.date} onChange={(e) => set("date", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Vendeur / fournisseur" optional className="col-span-2">
            <input value={form.vendor} onChange={(e) => set("vendor", e.target.value)} className={inputCls} />
          </Field>
          <label className="col-span-2 flex cursor-pointer items-start gap-2.5 rounded-md border bg-secondary/40 p-3 text-[13px]">
            <input
              type="checkbox"
              checked={recordTx}
              onChange={(e) => setRecordTx(e.target.checked)}
              className="mt-0.5 size-4 accent-[var(--primary)]"
            />
            <span>
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Landmark className="size-3.5 text-primary" /> Impacte la trésorerie
              </span>
              <span className="mt-0.5 block text-[12px] text-muted-foreground">
                Cochez si ce coût a été payé : une sortie apparaîtra dans les finances. Sinon, il reste un coût capitalisé (coût de revient uniquement).
              </span>
            </span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={busy}>Enregistrer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ChargeDialog({
  open, onClose, propertyId, onSaved,
}: {
  open: boolean; onClose: () => void; propertyId: string; onSaved: () => void;
}) {
  const [form, setForm] = React.useState({
    category: "MAINTENANCE", label: "", amount: "", frequency: "ONE_TIME",
    date: toInputDate(new Date()), paidBy: "OWNER", rebillable: false,
    status: "PAID", supplier: "", notes: "",
  });
  const set = (k: string, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  const [busy, setBusy] = React.useState(false);

  async function save() {
    if (!form.label || !form.amount) {
      toast.error("Libellé et montant sont requis.");
      return;
    }
    setBusy(true);
    try {
      await apiPost("/api/charges", { ...form, amount: Number(form.amount), propertyId });
      toast.success("Charge enregistrée");
      onSaved();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>Ajouter une charge</DialogTitle>
          <DialogDescription>
            Récurrente : les occurrences passées et les 3 prochains mois sont générées automatiquement.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Catégorie" required>
            <select value={form.category} onChange={(e) => set("category", e.target.value)} className={inputCls}>
              {Object.entries(CHARGE_CATEGORIES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="Nature">
            <select value={form.frequency} onChange={(e) => set("frequency", e.target.value)} className={inputCls}>
              {Object.entries(CHARGE_FREQUENCIES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="Libellé" required className="col-span-2">
            <input value={form.label} onChange={(e) => set("label", e.target.value)} className={inputCls} placeholder="Ex. Gardiennage 24 h" />
          </Field>
          <Field label="Montant (GNF)" required>
            <input type="number" min="0" value={form.amount} onChange={(e) => set("amount", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Date">
            <input type="date" value={form.date} onChange={(e) => set("date", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Supportée par">
            <select value={form.paidBy} onChange={(e) => set("paidBy", e.target.value)} className={inputCls}>
              <option value="OWNER">Propriétaire</option>
              <option value="TENANT">Locataire</option>
            </select>
          </Field>
          <Field label="Statut">
            <select value={form.status} onChange={(e) => set("status", e.target.value)} className={inputCls}>
              <option value="PAID">Payée</option>
              <option value="TO_PAY">À payer</option>
            </select>
          </Field>
          <Field label="Fournisseur" optional>
            <input value={form.supplier} onChange={(e) => set("supplier", e.target.value)} className={inputCls} />
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-[13px]">
            <input type="checkbox" checked={form.rebillable} onChange={(e) => set("rebillable", e.target.checked)} className="accent-[var(--primary)]" />
            Refacturable au locataire
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={busy}>Enregistrer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DocDialog({
  open, onClose, propertyId, onSaved,
}: {
  open: boolean; onClose: () => void; propertyId: string; onSaved: () => void;
}) {
  const [form, setForm] = React.useState({
    name: "", category: "OTHER", docDate: "", expiryDate: "", tags: "", comment: "",
  });
  const [file, setFile] = React.useState<{ name: string; mime: string; size: number; data: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  // Réinitialisation à chaque ouverture : aucun brouillon résiduel
  React.useEffect(() => {
    if (open) {
      setForm({ name: "", category: "OTHER", docDate: "", expiryDate: "", tags: "", comment: "" });
      setFile(null);
    }
  }, [open]);

  function pickFile(f: File | null) {
    if (!f) return;
    if (f.size > MAX_INLINE) {
      // Fichier volumineux : métadonnées seules (le dataUrl n'est PAS lu —
      // même comportement que la vue Documents, pas d'upload tenté pour rien)
      toast.info("Fichier volumineux : seules les métadonnées seront enregistrées (démo).");
      setFile({ name: f.name, mime: f.type, size: f.size, data: "" });
    } else {
      const reader = new FileReader();
      reader.onload = () => setFile({ name: f.name, mime: f.type, size: f.size, data: String(reader.result) });
      reader.readAsDataURL(f);
    }
    if (!form.name) set("name", f.name.replace(/\.[^.]+$/, ""));
  }

  async function save() {
    if (!form.name) {
      toast.error("Le nom du document est requis.");
      return;
    }
    setBusy(true);
    try {
      await apiPost("/api/docs", {
        ...form, propertyId,
        fileName: file?.name, mimeType: file?.mime, size: file?.size,
        fileData: file?.data,
        docDate: form.docDate || undefined, expiryDate: form.expiryDate || undefined,
      });
      toast.success("Document déposé");
      onSaved();
      onClose();
      setForm({ name: "", category: "OTHER", docDate: "", expiryDate: "", tags: "", comment: "" });
      setFile(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>Déposer un document</DialogTitle>
          <DialogDescription>Optionnel — le dépôt n'est jamais bloquant.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <label
            className="col-span-2 flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border border-dashed px-4 py-6 text-center transition-colors hover:border-primary/50 hover:bg-secondary/50"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              pickFile(e.dataTransfer.files?.[0] ?? null);
            }}
          >
            <Upload className="size-5 text-muted-foreground" />
            <span className="text-[13px] font-medium">
              {file ? file.name : "Glisser un fichier ou cliquer pour parcourir"}
            </span>
            <span className="text-[11.5px] text-muted-foreground">PDF ou image (jpeg, png, webp, gif) — facultatif</span>
            <input type="file" className="hidden" onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
          </label>
          <Field label="Nom du document" required className="col-span-2">
            <input value={form.name} onChange={(e) => set("name", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Catégorie">
            <select value={form.category} onChange={(e) => set("category", e.target.value)} className={inputCls}>
              {Object.entries(DOC_CATEGORIES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="Date du document" optional>
            <input type="date" value={form.docDate} onChange={(e) => set("docDate", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Date d'expiration" optional>
            <input type="date" value={form.expiryDate} onChange={(e) => set("expiryDate", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Tags" optional>
            <input value={form.tags} onChange={(e) => set("tags", e.target.value)} className={inputCls} placeholder="bail, 2026…" />
          </Field>
          <Field label="Commentaire" optional className="col-span-2">
            <textarea value={form.comment} onChange={(e) => set("comment", e.target.value)} className={`${inputCls} h-16 py-2`} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={busy}>Déposer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SaleDialog({
  open, onClose, property, propertyName, onSaved,
}: {
  open: boolean; onClose: () => void;
  property: string; propertyName: string; onSaved: () => void;
}) {
  const [form, setForm] = React.useState({
    buyerName: "", buyerPhone: "", buyerEmail: "",
    listPrice: "", listDate: "",
    salePrice: "", saleDate: toInputDate(new Date()), fees: "",
    paymentMode: "CASH", notes: "",
  });
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const [busy, setBusy] = React.useState(false);

  async function save(asListed: boolean) {
    if (asListed && !form.listPrice) {
      toast.error("Indiquez le prix demandé pour la mise en vente.");
      return;
    }
    if (!asListed && (!form.buyerName || !form.salePrice)) {
      toast.error("Acheteur et prix de vente requis.");
      return;
    }
    setBusy(true);
    try {
      await apiPost("/api/sales", {
        propertyId: property, propertyName,
        status: asListed ? "LISTED" : "SOLD",
        buyerName: form.buyerName || "—",
        buyerPhone: form.buyerPhone, buyerEmail: form.buyerEmail,
        listPrice: form.listPrice ? Number(form.listPrice) : undefined,
        listDate: form.listDate || undefined,
        salePrice: asListed ? 0 : Number(form.salePrice),
        saleDate: form.saleDate,
        fees: form.fees ? Number(form.fees) : 0,
        paymentMode: form.paymentMode, notes: form.notes,
      });
      toast.success(asListed ? "Bien mis en vente" : "Vente enregistrée — plus-value calculée");
      onSaved();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>Vente — {propertyName}</DialogTitle>
          <DialogDescription>
            Mettre en vente ou enregistrer la vente réalisée. La plus-value est calculée automatiquement.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Acheteur" required>
            <input value={form.buyerName} onChange={(e) => set("buyerName", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Téléphone" optional>
            <input value={form.buyerPhone} onChange={(e) => set("buyerPhone", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Prix demandé (GNF)" optional>
            <input type="number" min="0" value={form.listPrice} onChange={(e) => set("listPrice", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Date de mise en vente" optional>
            <input type="date" value={form.listDate} onChange={(e) => set("listDate", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Prix de vente (GNF)" required>
            <input type="number" min="0" value={form.salePrice} onChange={(e) => set("salePrice", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Date de vente" required>
            <input type="date" value={form.saleDate} onChange={(e) => set("saleDate", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Frais de vente (GNF)" optional>
            <input type="number" min="0" value={form.fees} onChange={(e) => set("fees", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Mode de paiement">
            <select value={form.paymentMode} onChange={(e) => set("paymentMode", e.target.value)} className={inputCls}>
              <option value="CASH">Comptant</option>
              <option value="INSTALLMENTS">Échelonné</option>
            </select>
          </Field>
          <Field label="Notes" optional className="col-span-2">
            <textarea value={form.notes} onChange={(e) => set("notes", e.target.value)} className={`${inputCls} h-16 py-2`} />
          </Field>
        </div>
        <DialogFooter className="sm:justify-between">
          <Button variant="outline" onClick={() => save(true)} disabled={busy}>
            Mettre en vente uniquement
          </Button>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>Annuler</Button>
            <Button onClick={() => save(false)} disabled={busy}>Enregistrer la vente</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function BulkUnitsDialog({
  open, onClose, parentId, onSaved,
}: {
  open: boolean; onClose: () => void; parentId: string; onSaved: () => void;
}) {
  const [form, setForm] = React.useState({ levels: 4, perLevel: 2, prefix: "Appartement", targetRent: "", type: "APARTMENT" });
  const set = (k: string, v: string | number) => setForm((f) => ({ ...f, [k]: v }));
  const [busy, setBusy] = React.useState(false);

  async function save() {
    setBusy(true);
    try {
      const res = await apiPost<{ created: number }>("/api/properties", {
        parentId,
        bulk: {
          levels: Number(form.levels), perLevel: Number(form.perLevel),
          prefix: form.prefix, type: form.type,
          targetRent: form.targetRent ? Number(form.targetRent) : undefined,
        },
      });
      toast.success(`${res.created} unités créées`);
      onSaved();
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
          <DialogTitle>Création en masse d'unités</DialogTitle>
          <DialogDescription>
            Ex. « 10 étages × 2 appartements » génère 20 unités nommées automatiquement.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Niveaux (étages)" required>
            <input type="number" min="1" max="60" value={form.levels}
              onChange={(e) => set("levels", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Unités par niveau" required>
            <input type="number" min="1" max="20" value={form.perLevel}
              onChange={(e) => set("perLevel", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Type d'unité">
            <select value={form.type} onChange={(e) => set("type", e.target.value)} className={inputCls}>
              {Object.entries(PROPERTY_TYPES).filter(([v]) => v !== "LAND" && v !== "BUILDING").map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="Loyer cible (GNF)" optional>
            <input type="number" min="0" value={form.targetRent}
              onChange={(e) => set("targetRent", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Préfixe de nom" className="col-span-2">
            <input value={form.prefix} onChange={(e) => set("prefix", e.target.value)} className={inputCls} />
          </Field>
        </div>
        <p className="rounded-md bg-secondary px-3 py-2 text-[12.5px] text-muted-foreground">
          {Number(form.levels) * Number(form.perLevel)} unités seront créées
          {form.targetRent ? ` avec un loyer cible de ${Number(form.targetRent).toLocaleString("fr-FR")} GNF` : ""}.
        </p>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={busy}>Créer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
