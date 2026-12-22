"use client";

// ————— Assistant IA — analyse du portefeuille, actions proposées à valider —————
import * as React from "react";
import { toast } from "sonner";
import { apiPost } from "@/lib/client";
import { useApp, type ViewKey } from "@/lib/store";
import type { AiAction, AiChatResponse } from "@/lib/types";
import { PageHeader, ProgressLux } from "@/components/app/ui/bits";
import { Button } from "@/components/ui/button";
import { Sparkles, SendHorizontal, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

type Msg = {
  role: "user" | "assistant";
  text: string;
  sources?: string[];
  actions?: AiAction[];
  confidence?: number;
  quota?: boolean;
};

const SUGGESTIONS = [
  "Quel bien m'a rapporté le plus cette année ?",
  "Quels loyers sont en retard ?",
  "En combien de temps vais-je amortir la villa Riviera ?",
  "Quels documents expirent bientôt ?",
  "Quelles charges sont anormales ?",
];

/** Navigation proposée par l'IA — résolue par mots-clés du libellé d'action */
const VIEW_KEYWORDS: { words: string[]; view: ViewKey }[] = [
  { words: ["loyer", "échéance", "echeance", "retard", "encaiss", "impayé", "impaye", "relance"], view: "rents" },
  { words: ["bail", "locatif", "échéancier", "echeancier"], view: "leases" },
  { words: ["locataire"], view: "tenants" },
  { words: ["facture", "quittance", "reçu", "recu", "proforma", "avoir"], view: "invoices" },
  { words: ["vente", "plus-value", "cession", "acheteur"], view: "sales" },
  { words: ["charge", "facture d'eau", "électricité"], view: "charges" },
  { words: ["finance", "trésorerie", "tresorerie", "compte", "solde", "mouvement"], view: "finances" },
  { words: ["document", "titre", "expir", "attestation", "assurance"], view: "documents" },
  { words: ["bien", "propriété", "propriete", "villa", "immeuble", "appartement", "terrain", "amortir", "amortissement", "fiche"], view: "properties" },
  { words: ["rapport", "export"], view: "reports" },
  { words: ["tableau de bord", "classement", "rentabilité", "rentabilite", "vue d'ensemble", "global"], view: "dashboard" },
];

function resolveView(label: string): ViewKey | null {
  const l = label.toLowerCase();
  for (const { words, view } of VIEW_KEYWORDS) {
    if (words.some((w) => l.includes(w))) return view;
  }
  return null;
}

function confidenceLabel(c: number): { text: string; tone: "success" | "warning" | "danger" } {
  if (c >= 0.75) return { text: "élevée", tone: "success" };
  if (c >= 0.45) return { text: "moyenne", tone: "warning" };
  return { text: "faible", tone: "danger" };
}

export function AiView() {
  const seed = useApp((s) => s.aiSeed);
  const setView = useApp((s) => s.setView);

  const [messages, setMessages] = React.useState<Msg[]>([]);
  const [input, setInput] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const seedSent = React.useRef(false);

  const scrollRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, pending]);

  const send = React.useCallback(async (question: string) => {
    const q = question.trim();
    if (!q || pending) return;
    setMessages((m) => [...m, { role: "user", text: q }]);
    setPending(true);
    try {
      const res = await apiPost<AiChatResponse>("/api/ai/chat", { question: q });
      const quota = res.confidence === 0 && res.answer.includes("limite des modèles gratuits");
      setMessages((m) => [
        ...m,
        {
          role: "assistant",
          text: res.answer,
          sources: res.sources ?? [],
          actions: res.actions ?? [],
          confidence: res.confidence,
          quota,
        },
      ]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "L'assistant est momentanément indisponible");
      setMessages((m) => [
        ...m,
        { role: "assistant", text: "Une erreur est survenue. Reformulez votre question ou réessayez dans un instant." },
      ]);
    } finally {
      setPending(false);
    }
  }, [pending]);

  // Intention globale : question pré-remplie dans le store (aiSeed — réservé
  // à un futur point d'entrée ; plus aucun écran ne la pose aujourd'hui)
  React.useEffect(() => {
    if (seed && !seedSent.current) {
      seedSent.current = true;
      useApp.setState({ aiSeed: null });
      void send(seed);
    }
  }, [seed, send]);

  const submit = () => {
    const q = input;
    if (!q.trim()) return;
    setInput("");
    void send(q);
  };

  const runAction = (a: AiAction) => {
    toast.success(`Action proposée par l'IA — validée : ${a.label}`);
    if (a.type === "open_view") {
      const target = resolveView(a.label);
      if (target) setView(target); // navigation neutre si aucun écran ne correspond
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Assistant IA"
        subtitle="Il propose, vous validez — chaque action financière requiert votre confirmation."
      />

      <div className="mx-auto flex h-[calc(100dvh_-_265px)] min-h-[480px] w-full max-w-3xl flex-col overflow-hidden rounded-[14px] border bg-card">
        {/* Fil de conversation */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
          {messages.length === 0 && !pending ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <div className="flex size-12 items-center justify-center rounded-[12px] bg-primary/10">
                <Sparkles className="size-6 text-primary" />
              </div>
              <p className="mt-4 font-display text-[24px] font-medium">Comment puis-je vous aider ?</p>
              <p className="mt-1 max-w-md text-[13px] leading-relaxed text-muted-foreground">
                L'assistant connaît vos biens, vos baux, vos loyers et vos charges. Posez votre
                question ou choisissez une suggestion.
              </p>
              <div className="mt-5 flex max-w-lg flex-wrap items-center justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    onClick={() => void send(s)}
                    className="rounded-full border px-3.5 py-1.5 text-[12.5px] text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {messages.map((m, i) =>
                m.role === "user" ? (
                  <div key={i} className="flex justify-end">
                    <p className="max-w-[85%] whitespace-pre-wrap rounded-[12px] bg-secondary px-4 py-2.5 text-[13.5px] leading-relaxed">
                      {m.text}
                    </p>
                  </div>
                ) : (
                  <div key={i} className="border-l-2 border-primary pl-4">
                    {m.quota ? (
                      <div className="flex items-start gap-2.5 rounded-[10px] border border-warning/30 bg-warning/10 px-3.5 py-3">
                        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
                        <div>
                          <p className="text-[13px] font-medium text-warning">Quota des modèles gratuits atteint</p>
                          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                            Réessayez dans quelques instants — vos questions et vos données restent enregistrées.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <p className="whitespace-pre-wrap text-[14px] leading-relaxed">{m.text}</p>
                    )}
                    {!m.quota && m.sources && m.sources.length > 0 && (
                      <p className="mt-2 text-[12px] text-muted-foreground">Sources : {m.sources.join(" · ")}</p>
                    )}
                    {!m.quota && m.confidence != null && (
                      <div className="mt-2 flex items-center gap-2.5">
                        <span className="text-[11.5px] text-muted-foreground">
                          Confiance : {confidenceLabel(m.confidence).text}
                        </span>
                        <ProgressLux
                          value={m.confidence}
                          tone={confidenceLabel(m.confidence).tone}
                          className="w-24"
                        />
                      </div>
                    )}
                    {m.actions && m.actions.length > 0 && (
                      <div className="mt-3 space-y-1.5">
                        <div className="flex flex-wrap gap-2">
                          {m.actions.map((a, j) => (
                            <Button key={j} variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => runAction(a)}>
                              <Sparkles className="size-3.5 text-primary" />
                              {a.label}
                            </Button>
                          ))}
                        </div>
                        <p className="text-[11px] text-muted-foreground">Soumis à votre validation</p>
                      </div>
                    )}
                  </div>
                )
              )}
              {pending && (
                <div className="border-l-2 border-primary/40 pl-4">
                  <p className="flex items-center gap-2 text-[13.5px] text-muted-foreground">
                    L'assistant analyse le portefeuille
                    <span className="inline-flex items-center gap-1" aria-label="Chargement">
                      <span className="size-1 animate-bounce rounded-full bg-primary [animation-delay:0ms]" />
                      <span className="size-1 animate-bounce rounded-full bg-primary [animation-delay:150ms]" />
                      <span className="size-1 animate-bounce rounded-full bg-primary [animation-delay:300ms]" />
                    </span>
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Saisie */}
        <div className="border-t px-4 py-3 sm:px-6">
          <div className="flex items-end gap-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              rows={1}
              placeholder="Posez une question sur votre portefeuille…"
              aria-label="Question pour l'assistant"
              className={cn(
                "max-h-32 min-h-[38px] w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-[13.5px]",
                "placeholder:text-muted-foreground/70 focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/15"
              )}
            />
            <Button onClick={submit} disabled={pending || !input.trim()} className="h-9 shrink-0 gap-1.5">
              <SendHorizontal className="size-4" />
              <span className="hidden sm:inline">Envoyer</span>
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Entrée pour envoyer · Maj+Entrée pour un saut de ligne — l'assistant peut se tromper,
            vérifiez les montants proposés.
          </p>
        </div>
      </div>
    </div>
  );
}
