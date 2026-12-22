// Point d'entrée runtime Next (Node) — heartbeat licence quotidien
// (édition Bureau uniquement : DESKTOP=1 + clé publique éditeur présente).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.DESKTOP !== "1") return;
  try {
    const { sendHeartbeat } = await import("@/lib/licensing");
    const run = () => {
      void sendHeartbeat();
    };
    setTimeout(run, 30_000); // premier contact après démarrage
    const id = setInterval(run, 6 * 3600_000); // puis toutes les 6 h
    if (typeof id.unref === "function") id.unref();
    console.log("[instrumentation] heartbeat licence activé (édition Bureau)");
  } catch (e) {
    console.error("[instrumentation] heartbeat indisponible", e);
  }
}
