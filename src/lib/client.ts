// Client d'API typé — transparent offline-first.
//
// Online  : réseau d'abord (source de vérité), retombée locale si le réseau
//           tombe PENDANT la requête (miroir prêt requis).
// Offline : lectures ET écritures servies localement (IndexedDB) ; les
//           écritures sont journalisées puis poussées au retour du réseau.
//
// Les routes non émulées (auth, utilisateurs, licences…) renvoient null du
// moteur local : on retente le réseau, et hors ligne un message clair est
// affiché au lieu d'une erreur technique.
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// Chargements dynamiques : le moteur offline (Dexie) ne doit jamais être
// embarqué côté serveur ni bloquer le premier rendu.
type OfflineApi = typeof import("./offline/local-api");
type MutationsApi = typeof import("./offline/mutations");
let offlineApiPromise: Promise<OfflineApi> | null = null;
let mutationsApiPromise: Promise<MutationsApi> | null = null;

function offlineApi(): Promise<OfflineApi> {
  return (offlineApiPromise ??= import("./offline/local-api"));
}
function mutationsApi(): Promise<MutationsApi> {
  return (mutationsApiPromise ??= import("./offline/mutations"));
}

/** Le miroir local est-il prêt à servir les lectures ? */
async function mirrorReady(): Promise<boolean> {
  try {
    return await (await offlineApi()).mirrorReady();
  } catch {
    return false;
  }
}

function isNetworkError(e: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  if (e instanceof TypeError) return true; // « Failed to fetch »
  if (e instanceof ApiError && e.status === 0) return true;
  const msg = e instanceof Error ? e.message : "";
  return /failed to fetch|networkerror|load failed|timeout|aborted/i.test(msg);
}

async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Erreur ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(message, res.status);
  }
  return res.json() as Promise<T>;
}

/** Erreur hors ligne claire (au lieu de « Failed to fetch »). */
function offlineUnavailableError(): ApiError {
  return new ApiError(
    "Hors ligne — cette action nécessite une connexion. Elle sera disponible au retour du réseau.",
    0
  );
}

export async function apiGet<T>(path: string): Promise<T> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    // Hors ligne : lecture locale directe (miroir prêt sinon erreur claire)
    if (await mirrorReady()) {
      return (await (await offlineApi()).localGet(path)) as T;
    }
    throw offlineUnavailableError();
  }
  try {
    return await handle<T>(await fetch(path, { cache: "no-store" }));
  } catch (e) {
    // Le réseau est tombé pendant la requête → retombée locale
    if (isNetworkError(e) && (await mirrorReady())) {
      return (await (await offlineApi()).localGet(path)) as T;
    }
    throw e;
  }
}

export async function apiSend<T>(
  path: string,
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  body?: unknown
): Promise<T> {
  const attemptLocal = async (): Promise<T> => {
    const result = await (await mutationsApi()).localMutate(method, path, body);
    if (result === null) throw offlineUnavailableError(); // route serveur-obligatoire
    return result as T;
  };

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return attemptLocal();
  }
  try {
    return await handle<T>(
      await fetch(path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    );
  } catch (e) {
    // Réseau tombé pendant l'écriture → écriture locale + sync différée
    if (isNetworkError(e)) {
      return attemptLocal();
    }
    throw e;
  }
}

export const apiPost = <T>(path: string, body?: unknown) => apiSend<T>(path, "POST", body);
export const apiPatch = <T>(path: string, body?: unknown) => apiSend<T>(path, "PATCH", body);
export const apiPut = <T>(path: string, body?: unknown) => apiSend<T>(path, "PUT", body);
export const apiDelete = <T = { ok: boolean }>(path: string) => apiSend<T>(path, "DELETE");
