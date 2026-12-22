// ───── Verrou d'écriture multi-onglets — vérifié À CHAUD à chaque écriture ─────
// Un seul onglet écrit à la fois : le verrou est demandé via navigator.locks
// (Web Locks API) au moment de l'écriture — pas via une croyance en cache.
// Si l'API n'existe pas (navigateur ancien) : fallback file d'attente locale.
"use client";

let fallbackHeld = false;
const waiters: Array<() => void> = [];

async function withFallback<T>(fn: () => Promise<T>): Promise<T> {
  while (fallbackHeld) {
    await new Promise<void>((r) => waiters.push(r));
  }
  fallbackHeld = true;
  try {
    return await fn();
  } finally {
    fallbackHeld = false;
    const next = waiters.shift();
    if (next) next();
  }
}

/**
 * Exécute fn sous verrou d'écriture exclusif.
 * - navigator.locks disponible : verrou cross-onglet garanti par le navigateur ;
 * - sinon : verrou intra-onglet (dégradé mais fonctionnel).
 */
export async function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && "locks" in navigator) {
    return navigator.locks.request("domaine-write-lock", fn);
  }
  return withFallback(fn);
}
