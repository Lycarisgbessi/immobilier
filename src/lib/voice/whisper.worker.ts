// ————— Worker de transcription locale — Whisper (Transformers.js) —————
// Le modèle (whisper-medium quantifié q8, ~250-300 Mo) est téléchargé UNE
// fois depuis le CDN Hugging Face, mis en cache par le navigateur (Cache
// Storage) : la transcription fonctionne ensuite 100 % hors ligne.
// Aucun audio ne quitte le poste : le worker reçoit un Float32Array 16 kHz
// mono et renvoie du texte.

/// <reference lib="webworker" />
import { pipeline, env, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";

// Cache navigateur uniquement — pas de modèles servis par l'app (le bundle
// de l'édition Bureau ne doit pas grossir de 300 Mo).
env.allowLocalModels = false;
env.useBrowserCache = true;

type ProgressEvt = {
  status: string;
  file?: string;
  loaded?: number;
  total?: number;
  progress?: number;
};

let transcriber: AutomaticSpeechRecognitionPipeline | null = null;
let loading: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
const fileBytes = new Map<string, { loaded: number; total: number }>();

function post(msg: Record<string, unknown>): void {
  (self as unknown as Worker).postMessage(msg);
}

function postProgress(): void {
  let loaded = 0;
  let total = 0;
  for (const v of fileBytes.values()) {
    loaded += v.loaded;
    total += v.total;
  }
  post({ type: "progress", loaded, total, progress: total > 0 ? loaded / total : 0 });
}

/** WebGPU disponible ? (Chrome/Edge ; sinon repli WASM universel) */
async function hasWebGPU(): Promise<boolean> {
  try {
    const nav = self.navigator as Navigator & { gpu?: { requestDevice(): Promise<unknown> } };
    if (!nav.gpu) return false;
    await nav.gpu.requestDevice();
    return true;
  } catch {
    return false;
  }
}

async function load(): Promise<AutomaticSpeechRecognitionPipeline> {
  if (transcriber) return transcriber;
  if (loading) return loading;
  loading = (async () => {
    const devices = (await hasWebGPU()) ? (["webgpu", "wasm"] as const) : (["wasm"] as const);
    let lastErr: unknown = null;
    for (const device of devices) {
      try {
        fileBytes.clear();
        const t = await pipeline("automatic-speech-recognition", "Xenova/whisper-medium", {
          dtype: { encoder_model: "q8", decoder_model_merged: "q8" },
          device,
          progress_callback: (p: ProgressEvt) => {
            if (p.status === "progress" && p.file && typeof p.loaded === "number" && typeof p.total === "number") {
              fileBytes.set(p.file, { loaded: p.loaded, total: p.total });
              postProgress();
            } else if (p.status === "done" && p.file) {
              fileBytes.set(p.file, { loaded: 1, total: 1 });
            }
          },
        });
        post({ type: "ready", device });
        return t;
      } catch (e) {
        lastErr = e;
        loading = null;
      }
    }
    post({ type: "error", error: lastErr instanceof Error ? lastErr.message : String(lastErr) });
    throw lastErr;
  })();
  return loading;
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data as { type: string; id?: number; audio?: Float32Array };
  if (msg.type === "load") {
    try {
      await load();
    } catch {
      /* erreur déjà postée */
    }
    return;
  }
  if (msg.type === "transcribe" && msg.audio) {
    try {
      const t = await load();
      const out = await t(msg.audio, {
        language: "french",
        task: "transcribe",
        chunk_length_s: 30,
        stride_length_s: 5,
      });
      const text = (Array.isArray(out) ? out[0]?.text : out?.text) ?? "";
      post({ type: "result", id: msg.id, text: String(text).trim() });
    } catch (err) {
      post({ type: "error", id: msg.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
};
