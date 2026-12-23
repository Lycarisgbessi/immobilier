"use client";

// ————— Moteur vocal partagé — worker Whisper en singleton —————
// Le worker survit à la navigation SPA (état au niveau module) ; le hook ne
// fait que s'y abonner. Le modèle est téléchargé sur demande explicite, mis
// en cache par le navigateur, puis la transcription marche hors ligne.

import { useCallback, useEffect, useState } from "react";

export interface VoiceEngineStatus {
  status: "unloaded" | "loading" | "ready" | "error";
  progress: number; // 0..1 pendant le téléchargement
  error?: string;
  cached: boolean; // modèle déjà téléchargé (flag local persistant)
}

let worker: Worker | null = null;
const listeners = new Set<(s: VoiceEngineStatus) => void>();
let shared: VoiceEngineStatus = { status: "unloaded", progress: 0, cached: false };
let seq = 0;
const pending = new Map<number, { resolve: (t: string) => void; reject: (e: Error) => void }>();

const CACHE_FLAG = "orbis-voice-model-ready";
try {
  shared.cached = localStorage.getItem(CACHE_FLAG) === "1";
} catch {
  /* stockage indisponible */
}

function publish(next: VoiceEngineStatus): void {
  shared = next;
  for (const l of listeners) l({ ...next });
}

function ensureWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./whisper.worker.ts", import.meta.url));
  worker.onmessage = (e: MessageEvent) => {
    const m = e.data as { type: string; id?: number; text?: string; error?: string; progress?: number };
    if (m.type === "progress") {
      publish({ status: "loading", progress: Math.min(1, m.progress ?? 0), cached: shared.cached });
    } else if (m.type === "ready") {
      try {
        localStorage.setItem(CACHE_FLAG, "1");
      } catch {
        /* stockage indisponible */
      }
      publish({ status: "ready", progress: 1, cached: true });
    } else if (m.type === "error") {
      if (m.id != null && pending.has(m.id)) {
        const p = pending.get(m.id)!;
        pending.delete(m.id);
        p.reject(new Error(m.error ?? "Erreur de transcription"));
      } else {
        publish({
          status: "error",
          progress: 0,
          error: m.error ?? "Chargement du modèle impossible",
          cached: shared.cached,
        });
      }
    } else if (m.type === "result" && m.id != null) {
      const p = pending.get(m.id);
      if (p) {
        pending.delete(m.id);
        p.resolve(m.text ?? "");
      }
    }
  };
  worker.onerror = (e) => {
    publish({ status: "error", progress: 0, error: e.message || "Worker indisponible", cached: shared.cached });
  };
  return worker;
}

/** Blob audio (webm/opus…) → Float32Array 16 kHz mono, format attendu par
 * Whisper. Décodage natif puis rééchantillonnage via OfflineAudioContext. */
async function blobToMono16k(blob: Blob): Promise<Float32Array> {
  const ctx = new AudioContext();
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  await ctx.close();
  const rate = 16_000;
  const frames = Math.max(1, Math.ceil(decoded.duration * rate));
  const offline = new OfflineAudioContext(1, frames, rate);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0).slice();
}

export function useVoiceEngine() {
  const [st, setSt] = useState<VoiceEngineStatus>(shared);
  useEffect(() => {
    listeners.add(setSt);
    setSt({ ...shared });
    return () => {
      listeners.delete(setSt);
    };
  }, []);

  /** Télécharge (une fois) et initialise le modèle — sur action utilisateur. */
  const ensureLoaded = useCallback(async () => {
    const w = ensureWorker();
    try {
      await navigator.storage?.persist?.();
    } catch {
      /* persistance refusée : le cache reste évictable */
    }
    if (shared.status === "ready") return;
    publish({ status: "loading", progress: shared.status === "loading" ? shared.progress : 0, cached: shared.cached });
    w.postMessage({ type: "load" });
  }, []);

  /** Transcrit un enregistrement — le modèle doit être prêt (sinon chargé). */
  const transcribe = useCallback(async (blob: Blob): Promise<string> => {
    const w = ensureWorker();
    if (shared.status !== "ready") {
      publish({ status: "loading", progress: 0, cached: shared.cached });
      w.postMessage({ type: "load" });
    }
    const audio = await blobToMono16k(blob);
    return new Promise<string>((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      w.postMessage({ type: "transcribe", id, audio }, [audio.buffer]);
    });
  }, []);

  return { engine: st, ensureLoaded, transcribe };
}
