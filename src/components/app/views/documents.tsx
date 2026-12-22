"use client";

// ————— Documents (GED globale) : dépôt drag & drop, filtres, échéances —————
import * as React from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiDelete } from "@/lib/client";
import type { DocItem, PropertyItem } from "@/lib/types";
import {
  KpiCard, PageHeader, SectionCard, Field, inputCls, Percent, useCanWrite,
} from "@/components/app/ui/bits";
import { DataTable, type Column } from "@/components/app/ui/data-table";
import { DOC_CATEGORIES, label } from "@/lib/constants";
import { fmtDate, toInputDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Clock, ExternalLink, Eye, FileText, Paperclip, Trash2, Upload } from "lucide-react";
import { cn } from "@/lib/utils";

const MAX_INLINE = 1_100_000; // au-delà : métadonnées seules

/** Jours entre aujourd'hui (minuit) et une date ISO — null si absente/invalide */
function daysUntil(iso?: string | null): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  const today = new Date();
  const a = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const b = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

function fmtSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1).replace(".", ",")} Mo`;
  return `${Math.round(bytes / 1024)} Ko`;
}

async function invalidateAll(qc: QueryClient) {
  await Promise.all(
    [["docs"], ["properties"], ["dashboard"], ["alerts"]].map((key) =>
      qc.invalidateQueries({ queryKey: key })
    )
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

export function DocumentsView() {
  const canWrite = useCanWrite();
  const qc = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["docs"],
    queryFn: () => apiGet<{ docs: DocItem[] }>("/api/docs"),
  });
  const { data: propsData, isLoading: propsLoading } = useQuery({
    queryKey: ["properties"],
    queryFn: () => apiGet<{ properties: PropertyItem[] }>("/api/properties"),
  });

  const docs = data?.docs ?? [];
  const properties = propsData?.properties ?? [];
  const roots = properties.filter((p) => !p.parentId);

  // KPI
  const kpis = React.useMemo(() => {
    let soon = 0;
    let expired = 0;
    for (const d of docs) {
      const n = daysUntil(d.expiryDate);
      if (n == null) continue;
      if (n < 0) expired += 1;
      else if (n <= 60) soon += 1;
    }
    return { total: docs.length, soon, expired };
  }, [docs]);

  const completeness = React.useMemo(() => {
    if (roots.length === 0) return null;
    return roots.reduce((s, p) => s + (p.metrics?.dossierCompleteness ?? 0), 0) / roots.length / 100;
  }, [roots]);

  // Filtres
  const [catFilter, setCatFilter] = React.useState("");
  const [propFilter, setPropFilter] = React.useState("");
  const [soonOnly, setSoonOnly] = React.useState(false);

  const hasFilters = Boolean(catFilter || propFilter || soonOnly);

  function resetFilters() {
    setCatFilter("");
    setPropFilter("");
    setSoonOnly(false);
  }

  const filtered = React.useMemo(
    () =>
      docs.filter((d) => {
        if (catFilter && d.category !== catFilter) return false;
        if (propFilter && d.propertyId !== propFilter) return false;
        if (soonOnly) {
          const n = daysUntil(d.expiryDate);
          if (n == null || n < 0 || n > 60) return false;
        }
        return true;
      }),
    [docs, catFilter, propFilter, soonOnly]
  );

  // Formulaire de dépôt
  const [form, setForm] = React.useState({
    name: "",
    category: "OTHER",
    propertyId: "",
    docDate: "",
    expiryDate: "",
    tags: "",
    comment: "",
  });
  const [file, setFile] = React.useState<{ name: string; mime: string; size: number; data: string | null } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  function pickFile(f: File | null) {
    if (!f) return;
    if (!form.name) set("name", f.name.replace(/\.[^.]+$/, ""));
    if (f.size > MAX_INLINE) {
      toast.info("Fichier volumineux : seules les métadonnées seront enregistrées.");
      setFile({ name: f.name, mime: f.type, size: f.size, data: null });
    } else {
      const reader = new FileReader();
      reader.onload = () => setFile({ name: f.name, mime: f.type, size: f.size, data: String(reader.result) });
      reader.readAsDataURL(f);
    }
  }

  async function save() {
    if (!form.name.trim()) {
      toast.error("Le nom du document est requis.");
      return;
    }
    setBusy(true);
    try {
      const res = await apiPost<{ id: string; fileStored: boolean }>("/api/docs", {
        propertyId: form.propertyId || undefined,
        name: form.name.trim(),
        category: form.category,
        fileName: file?.name,
        mimeType: file?.mime,
        size: file?.size,
        fileData: file?.data ?? undefined,
        docDate: form.docDate || undefined,
        expiryDate: form.expiryDate || undefined,
        tags: form.tags || undefined,
        comment: form.comment || undefined,
      });
      if (file && !res.fileStored) {
        toast.info("Document enregistré — fichier trop volumineux, métadonnées seules conservées.");
      } else {
        toast.success("Document déposé");
      }
      await invalidateAll(qc);
      setForm({ name: "", category: "OTHER", propertyId: "", docDate: "", expiryDate: "", tags: "", comment: "" });
      setFile(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    } finally {
      setBusy(false);
    }
  }

  // Seuls les types sûrs sont ouverts dans un onglet ; le serveur (415) ne sert
  // déjà que des images/PDF — ce contrôle neutralise tout contenu historique
  // non conforme et bloque toute exécution de script via blob:.
  const SAFE_PREVIEW_MIME = /^(image\/(?:png|jpe?g|webp|gif)|application\/pdf)$/;

  async function previewDoc(id: string) {
    try {
      const res = await apiGet<{ dataUrl: string; mimeType?: string | null; fileName?: string | null }>(
        `/api/docs/${id}`
      );
      const [meta, b64] = res.dataUrl.split(",");
      const mime =
        res.mimeType || meta?.split(";")[0]?.split(":")[1] || "application/octet-stream";
      if (!SAFE_PREVIEW_MIME.test(mime)) {
        toast.info("Type de fichier non affichable dans l'application.");
        return;
      }
      const byteString = atob(b64);
      const ab = new ArrayBuffer(byteString.length);
      const ia = new Uint8Array(ab);
      for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
      const blob = new Blob([ab], { type: mime });
      const url = URL.createObjectURL(blob);
      // noopener : l'onglet ouvert ne peut pas manipuler window.opener
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      toast.info(
        e instanceof Error && e.message.includes("non autorisé")
          ? e.message
          : "Fichier non stocké en démo — métadonnées seules."
      );
    }
  }

  async function removeDoc(d: DocItem) {
    if (!confirm(`Supprimer « ${d.name} » ?`)) return;
    try {
      await apiDelete(`/api/docs/${d.id}`);
      toast.success("Document supprimé");
      await invalidateAll(qc);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erreur");
    }
  }

  const columns: Column<DocItem>[] = [
    {
      key: "name",
      label: "Nom",
      sortValue: (d) => d.name,
      render: (d) => (
        <span className="flex flex-col leading-tight">
          <span className="font-medium">{d.name}</span>
          {d.tags && (
            <span className="text-[11px] text-muted-foreground">
              {d.tags.split(",").map((t) => t.trim()).filter(Boolean).join(" · ")}
            </span>
          )}
        </span>
      ),
    },
    {
      key: "category",
      label: "Catégorie",
      sortValue: (d) => label(DOC_CATEGORIES, d.category),
      hideBelow: "sm",
      render: (d) => <span className="text-muted-foreground">{label(DOC_CATEGORIES, d.category)}</span>,
    },
    {
      key: "property",
      label: "Bien",
      sortValue: (d) => d.propertyName ?? "",
      hideBelow: "md",
      render: (d) => <span className="text-muted-foreground">{d.propertyName ?? "—"}</span>,
    },
    {
      key: "docDate",
      label: "Document daté du",
      sortValue: (d) => d.docDate ?? "",
      hideBelow: "md",
      render: (d) => <span className="tnum whitespace-nowrap">{fmtDate(d.docDate)}</span>,
    },
    {
      key: "expiryDate",
      label: "Expiration",
      sortValue: (d) => d.expiryDate ?? "",
      render: (d) => {
        const n = daysUntil(d.expiryDate);
        const cls = n != null && n < 0 ? "text-destructive" : n != null && n <= 60 ? "text-warning" : "";
        return (
          <span className={cn("tnum whitespace-nowrap", cls)}>
            {fmtDate(d.expiryDate)}
            {n != null && n < 0 ? " · expiré" : ""}
          </span>
        );
      },
    },
    {
      key: "file",
      label: "Fichier",
      hideBelow: "lg",
      render: (d) => (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Paperclip className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="text-[12px] tnum">{fmtSize(d.size)}</span>
          {d.hasFile && (
            <button
              onClick={() => previewDoc(d.id)}
              className="flex size-7 items-center justify-center rounded-md transition-colors hover:bg-secondary hover:text-foreground"
              title="Aperçu du fichier"
              aria-label={`Aperçu du fichier ${d.name}`}
            >
              <Eye className="size-3.5" />
            </button>
          )}
        </span>
      ),
    },
    {
      key: "preview",
      label: "Aperçu",
      align: "center",
      render: (d) =>
        d.hasFile ? (
          <button
            onClick={() => previewDoc(d.id)}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            title="Ouvrir le document dans un nouvel onglet"
            aria-label={`Ouvrir ${d.name}`}
          >
            <ExternalLink className="size-3.5" />
          </button>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "actions",
      label: "",
      align: "right",
      width: "56px",
      render: (d) =>
        canWrite ? (
          <button
            onClick={() => removeDoc(d)}
            title="Supprimer"
            aria-label={`Supprimer le document ${d.name}`}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
          </button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Documents"
        subtitle="Gestion documentaire du portefeuille — titres, baux, assurances et échéances"
        actions={
          canWrite ? (
            <Button onClick={save} disabled={busy}>
              <Upload className="size-4" /> Déposer un document
            </Button>
          ) : undefined
        }
      />

      {/* KPI */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Total documents"
          value={String(kpis.total)}
          hint="Tous biens confondus"
          loading={isLoading}
        />
        <KpiCard
          label="Expirant sous 60 jours"
          value={String(kpis.soon)}
          hint="À renouveler prochainement"
          loading={isLoading}
        />
        <KpiCard
          label="Expirés"
          value={String(kpis.expired)}
          hint="Date d'expiration dépassée"
          loading={isLoading}
        />
        <KpiCard
          label="Complétude moyenne des dossiers"
          value={<Percent value={completeness} />}
          hint="Checklist documentaire des biens"
          loading={propsLoading}
        />
      </div>

      {/* Zone de dépôt */}
      {canWrite && (
      <SectionCard
        title="Déposer un document"
        subtitle="Glisser-déposer ou parcourir — fichier joints jusqu'à 1,1 Mo"
        bodyClassName="p-4"
      >
        <label
          className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border border-dashed px-4 py-6 text-center transition-colors hover:border-primary/50 hover:bg-secondary/50"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            pickFile(e.dataTransfer.files?.[0] ?? null);
          }}
        >
          <Upload className="size-5 text-muted-foreground" aria-hidden="true" />
          <span className="text-[13px] font-medium">
            {file ? file.name : "Glisser un fichier ici ou cliquer pour parcourir"}
          </span>
          <span className="text-[11.5px] text-muted-foreground">
            PDF ou image (jpeg, png, webp, gif) — au-delà de 1,1 Mo, seules les métadonnées sont conservées
          </span>
          <input type="file" className="hidden" onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
        </label>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          <Field label="Nom du document" required className="md:col-span-2">
            <input value={form.name} onChange={(e) => set("name", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Catégorie">
            <select value={form.category} onChange={(e) => set("category", e.target.value)} className={inputCls}>
              {Object.entries(DOC_CATEGORIES).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="Bien associé" optional>
            <select
              value={form.propertyId}
              onChange={(e) => set("propertyId", e.target.value)}
              className={inputCls}
              disabled={propsLoading}
            >
              <option value="">— Aucun bien —</option>
              <PropertyOptions properties={properties} />
            </select>
          </Field>
          <Field label="Date du document" optional>
            <input type="date" value={form.docDate} onChange={(e) => set("docDate", e.target.value)} className={inputCls} />
          </Field>
          <Field label="Date d'expiration" optional>
            <input
              type="date"
              value={form.expiryDate}
              onChange={(e) => set("expiryDate", e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="Tags" optional>
            <input value={form.tags} onChange={(e) => set("tags", e.target.value)} className={inputCls} placeholder="bail, 2026…" />
          </Field>
          <Field label="Commentaire" optional className="md:col-span-2">
            <input value={form.comment} onChange={(e) => set("comment", e.target.value)} className={inputCls} />
          </Field>
        </div>
      </SectionCard>
      )}

      {/* Filtres + tableau */}
      <SectionCard title="Registre documentaire" subtitle={`${filtered.length} document${filtered.length > 1 ? "s" : ""} affiché${filtered.length > 1 ? "s" : ""}`} bodyClassName="p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className={`h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-48 text-[12.5px]`}
            aria-label="Filtrer par catégorie"
          >
            <option value="">Toutes les catégories</option>
            {Object.entries(DOC_CATEGORIES).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
          <select
            value={propFilter}
            onChange={(e) => setPropFilter(e.target.value)}
            className={`h-8 rounded-md border border-input bg-background px-2.5 text-[12.5px] focus-visible:outline-none focus-visible:border-primary/60 w-48 text-[12.5px]`}
            aria-label="Filtrer par bien"
          >
            <option value="">Tous les biens</option>
            <PropertyOptions properties={properties} />
          </select>
          <label className="flex h-8 items-center gap-2 rounded-md border px-3 text-[12.5px]">
            <input
              type="checkbox"
              checked={soonOnly}
              onChange={(e) => setSoonOnly(e.target.checked)}
              className="accent-[var(--primary)]"
            />
            Expire sous 60 jours
          </label>
        </div>

        <DataTable
          rows={filtered}
          getId={(d) => d.id}
          loading={isLoading}
          searchable
          searchPlaceholder="Rechercher un document…"
          emptyIcon={FileText}
          emptyTitle={hasFilters ? "Aucun document pour ces filtres" : "Aucun document"}
          emptyHint={
            hasFilters
              ? "Ajustez ou réinitialisez les filtres pour élargir la recherche."
              : "Déposez un titre foncier, un bail, une assurance… pour constituer les dossiers."
          }
          emptyAction={
            hasFilters ? (
              <Button variant="outline" onClick={resetFilters}>
                <Clock className="size-4" /> Réinitialiser les filtres
              </Button>
            ) : undefined
          }
          columns={columns}
          initialSort={{ key: "expiryDate", dir: "asc" }}
          pageSize={12}
        />
      </SectionCard>
    </div>
  );
}
