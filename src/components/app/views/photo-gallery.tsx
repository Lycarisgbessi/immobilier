"use client";

// ————— Galerie photos réutilisable d'un bien : vignettes, visionneuse, ajout / légende / suppression —————
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, apiPost, apiPatch, apiDelete, ApiError } from "@/lib/client";
import { SectionCard, EmptyState, ProgressLux, inputCls } from "@/components/app/ui/bits";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ImagePlus, Images, Star, Trash2, Loader2, Pencil, StarOff } from "lucide-react";
import { fmtDate } from "@/lib/format";

export interface PropertyPhoto {
  id: string;
  /** URL binaire servie par l'API (auth cookie) — plus aucun dataUrl dans les listes */
  rawUrl: string;
  caption: string | null;
  sort: number;
  createdAt: string;
}

/* ——— Redimensionnement côté client (max 1200px côté long, JPEG 0.75, orientation EXIF) ——— */

async function loadImage(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    try {
      // "from-image" : applique l'orientation EXIF (photos iOS/Android en portrait)
      return await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
    } catch {
      /* repli <img> ci-dessous */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function resizeImage(file: File): Promise<string> {
  const source = await loadImage(file);
  const w0 = "width" in source ? source.width : 0;
  const h0 = "height" in source ? source.height : 0;
  const max = 1200;
  const scale = Math.min(1, max / Math.max(w0, h0, 1));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas indisponible sur ce navigateur");
  ctx.drawImage(source as CanvasImageSource, 0, 0, w, h);
  if ("close" in source && typeof source.close === "function") source.close();
  return canvas.toDataURL("image/jpeg", 0.75);
}

/* ——— Galerie ——— */

export function PhotoGallery({
  propertyId,
  canWrite,
  mainPhotoUrl,
  onSetMain,
}: {
  propertyId: string;
  canWrite: boolean;
  mainPhotoUrl: string | null;
  onSetMain?: (dataUrl: string) => void;
}) {
  const qc = useQueryClient();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [deleteId, setDeleteId] = React.useState<string | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [progress, setProgress] = React.useState({ done: 0, total: 0 });

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["photos", propertyId],
    queryFn: () => apiGet<{ photos: PropertyPhoto[] }>(`/api/properties/${propertyId}/photos`),
    enabled: !!propertyId,
  });
  const photos = data?.photos ?? [];

  async function invalidate() {
    await qc.invalidateQueries({ queryKey: ["photos", propertyId] });
  }

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setProgress({ done: 0, total: files.length });
    let ok = 0;
    let fail = 0;
    for (const file of Array.from(files)) {
      try {
        if (!file.type.startsWith("image/")) throw new Error("fichier non image");
        const dataUrl = await resizeImage(file);
        await apiPost<{ id: string; sort: number }>(`/api/properties/${propertyId}/photos`, { dataUrl });
        ok++;
      } catch (e) {
        fail++;
        toast.error(
          `${file.name} — ${e instanceof ApiError ? e.message : e instanceof Error ? e.message : "échec de l'envoi"}`
        );
      }
      setProgress((p) => ({ ...p, done: p.done + 1 }));
    }
    setUploading(false);
    setProgress({ done: 0, total: 0 });
    if (fileRef.current) fileRef.current.value = "";
    if (ok > 0) {
      toast.success(
        fail === 0
          ? `${ok} photo${ok > 1 ? "s" : ""} ajoutée${ok > 1 ? "s" : ""}`
          : `${ok} photo${ok > 1 ? "s" : ""} ajoutée${ok > 1 ? "s" : ""}, ${fail} échec${fail > 1 ? "s" : ""}`
      );
      await invalidate();
    }
  }

  async function removePhoto(photo: PropertyPhoto) {
    try {
      await apiDelete(`/api/properties/${propertyId}/photos/${photo.id}`);
      toast.success("Photo supprimée");
      setDeleteId(null);
      setOpenId(null);
      await invalidate();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Suppression impossible");
    }
  }

  const openPhoto = photos.find((p) => p.id === openId) ?? null;
  const openIndex = openPhoto ? photos.findIndex((p) => p.id === openPhoto.id) + 1 : 0;
  const deletePhoto = photos.find((p) => p.id === deleteId) ?? null;

  return (
    <SectionCard
      title="Galerie photos"
      subtitle={
        isLoading
          ? "Chargement…"
          : photos.length === 0
            ? "Aucune photo — illustrez le dossier du bien."
            : `${photos.length} photo${photos.length > 1 ? "s" : ""} — cliquez pour agrandir`
      }
      actions={
        canWrite ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            aria-label="Ajouter des photos à la galerie"
          >
            {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <ImagePlus className="size-3.5" />}
            Ajouter des photos
          </Button>
        ) : undefined
      }
    >
      {/* Input fichier multiple — déclenché par le bouton ou l'état vide */}
      {canWrite && (
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
          aria-label="Sélectionner des images"
        />
      )}

      {uploading && progress.total > 0 && (
        <div className="mb-4 space-y-1.5" aria-live="polite">
          <div className="flex items-center justify-between text-[12px] text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Loader2 className="size-3 animate-spin" /> Envoi des photos…
            </span>
            <span className="tnum">{progress.done}/{progress.total}</span>
          </div>
          <ProgressLux value={progress.done / progress.total} />
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="lux-skeleton aspect-square rounded-[10px] bg-secondary" />
          ))}
        </div>
      ) : isError ? (
        <EmptyState
          icon={Images}
          title="Galerie indisponible"
          hint={error instanceof ApiError ? error.message : "Erreur de chargement des photos."}
        />
      ) : photos.length === 0 ? (
        <EmptyState
          icon={Images}
          title="Aucune photo"
          hint="Ajoutez des photos du bien — elles seront redimensionnées automatiquement (max 1200 px)."
          action={
            canWrite ? (
              <Button variant="outline" onClick={() => fileRef.current?.click()}>
                <ImagePlus className="size-4" /> Ajouter des photos
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {photos.map((photo, i) => {
            const isMain = photo.rawUrl === mainPhotoUrl;
            return (
              <div
                key={photo.id}
                className="group relative aspect-square overflow-hidden rounded-[10px] border bg-secondary"
              >
                <img
                  src={photo.rawUrl}
                  alt={photo.caption ?? `Photo ${i + 1}`}
                  loading="lazy"
                  className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
                {isMain && (
                  <span className="absolute left-2 top-2 flex items-center gap-1 rounded-sm border border-white/30 bg-black/55 px-1.5 py-0.5 text-[10.5px] font-medium text-white">
                    <Star className="size-3 fill-current" /> Principale
                  </span>
                )}
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/60 via-black/0 to-black/0 opacity-0 transition-opacity group-hover:opacity-100" />
                {photo.caption && (
                  <p className="pointer-events-none absolute inset-x-2 bottom-1.5 truncate text-[11.5px] text-white opacity-0 transition-opacity group-hover:opacity-100">
                    {photo.caption}
                  </p>
                )}
                {/* Bouton de visionneuse couvrant la vignette */}
                <button
                  onClick={() => setOpenId(photo.id)}
                  className="absolute inset-0"
                  aria-label={photo.caption ? `Voir la photo — ${photo.caption}` : `Voir la photo ${i + 1}`}
                />
                {/* Actions rapides (survol ou focus clavier) */}
                {canWrite && (
                  <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                    {!isMain && onSetMain && (
                      <button
                        onClick={() => onSetMain(photo.rawUrl)}
                        className="flex size-7 items-center justify-center rounded-md bg-white/85 text-[#1a1a1a] transition-opacity hover:opacity-80"
                        title="Définir comme photo principale"
                        aria-label="Définir comme photo principale"
                      >
                        <Star className="size-3.5" />
                      </button>
                    )}
                    <button
                      onClick={() => setDeleteId(photo.id)}
                      className="flex size-7 items-center justify-center rounded-md bg-white/85 text-destructive transition-opacity hover:opacity-80"
                      title="Supprimer la photo"
                      aria-label="Supprimer la photo"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Visionneuse : image en grand, légende éditable, actions */}
      <Dialog open={!!openPhoto} onOpenChange={(v) => !v && setOpenId(null)}>
        <DialogContent className="sm:max-w-2xl">
          {openPhoto && (
            <>
              <DialogHeader>
                <DialogTitle className="font-display text-[20px] font-medium">
                  {openPhoto.caption || `Photo ${openIndex}`}
                </DialogTitle>
                <DialogDescription>
                  Photo {openIndex} / {photos.length}
                  {openPhoto.createdAt ? ` · ajoutée le ${fmtDate(openPhoto.createdAt)}` : ""}
                  {openPhoto.rawUrl === mainPhotoUrl ? " · photo principale" : ""}
                </DialogDescription>
              </DialogHeader>
              <img
                src={openPhoto.rawUrl}
                alt={openPhoto.caption ?? "Photo du bien"}
                className="max-h-[58vh] w-full rounded-md border bg-secondary object-contain"
              />
              {canWrite && (
                <CaptionEditor
                  propertyId={propertyId}
                  photo={openPhoto}
                  onSaved={invalidate}
                />
              )}
              <DialogFooter className="gap-2 sm:justify-between">
                {canWrite ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {openPhoto.rawUrl !== mainPhotoUrl && onSetMain && (
                      <Button variant="outline" onClick={() => onSetMain(openPhoto.rawUrl)}>
                        <Star className="size-4" /> Définir comme photo principale
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      onClick={() => setDeleteId(openPhoto.id)}
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="size-4" /> Supprimer
                    </Button>
                  </div>
                ) : (
                  <span />
                )}
                <Button variant="ghost" onClick={() => setOpenId(null)}>Fermer</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Confirmation de suppression (depuis la vignette ou la visionneuse) */}
      <AlertDialog open={!!deletePhoto} onOpenChange={(v) => !v && setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Supprimer cette photo ?</AlertDialogTitle>
            <AlertDialogDescription>
              Action définitive — la vignette disparaîtra de la galerie du bien.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deletePhoto && removePhoto(deletePhoto)}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              Supprimer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SectionCard>
  );
}

/* ——— Édition de légende inline (visionneuse) ——— */
function CaptionEditor({
  propertyId,
  photo,
  onSaved,
}: {
  propertyId: string;
  photo: PropertyPhoto;
  onSaved: () => Promise<void>;
}) {
  const [draft, setDraft] = React.useState(photo.caption ?? "");
  const [busy, setBusy] = React.useState(false);
  const dirty = draft !== (photo.caption ?? "");

  React.useEffect(() => {
    setDraft(photo.caption ?? "");
  }, [photo.id, photo.caption]);

  async function save() {
    setBusy(true);
    try {
      await apiPatch(`/api/properties/${propertyId}/photos/${photo.id}`, { caption: draft });
      toast.success("Légende enregistrée");
      await onSaved();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Enregistrement impossible");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-end gap-2">
      <div className="flex-1 space-y-1.5">
        <label htmlFor="photo-caption" className="text-[13px] font-medium">
          Légende
        </label>
        <input
          id="photo-caption"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Ex. Façade principale, vue sur la mer…"
          className={inputCls}
          maxLength={200}
        />
      </div>
      <Button
        onClick={save}
        disabled={busy || !dirty}
        aria-label="Enregistrer la légende"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Pencil className="size-4" />}
        Enregistrer
      </Button>
    </div>
  );
}
