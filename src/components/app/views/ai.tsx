"use client";

// ————— Assistant IA — analyse du portefeuille, actions proposées à valider —————
import * as React from "react";
import { toast } from "sonner";
import { useOnline } from "@reactuses/core";
import { apiPost } from "@/lib/client";
import { useApp, type ViewKey } from "@/lib/store";
import type { AiAction, AiChatResponse } from "@/lib/types";
import { resolveDrafts, type ResolvedDraft } from "@/lib/voice/resolve";
import type { DraftFields, DraftKind } from "@/lib/voice/parse";
import { PageHeader, ProgressLux } from "@/components/app/ui/bits";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Sparkles, SendHorizontal, TriangleAlert, Loader2 } from "lucide-react";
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

/** Vues ciblables explicitement via payload open_view. */
const VIEW_KEYS: ViewKey[] = [
  "dashboard", "properties", "tenants", "leases", "rents", "invoices",
  "sales", "charges", "incidents", "finances", "documents", "reports",
];

function confidenceLabel(c: number): { text: string; tone: "success" | "warning" | "danger" } {
  if (c >= 0.75) return { text: "élevée", tone: "success" };
  if (c >= 0.45) return { text: "moyenne", tone: "warning" };
  return { text: "faible", tone: "danger" };
}

// ————— Exécution réelle des actions d'insertion proposées par l'IA —————
// Les noms donnés par le LLM sont résolus contre le miroir local (mêmes
// helpers que la vue Voix), l'utilisateur confirme, puis l'écriture part par
// apiPost — en ligne ET hors ligne (moteur local + quittance + sync).

const INSERT_KINDS: Record<string, DraftKind> = {
  record_payment: "payment",
  create_incident: "incident",
  create_expense: "expense",
  create_tenant: "tenant",
  create_lease: "lease",
};

const KIND_LABEL: Record<string, string> = {
  record_payment: "Paiement",
  create_incident: "Intervention",
  create_expense: "Dépense",
  create_tenant: "Locataire",
  create_lease: "Bail",
};

const nullFields: DraftFields = {
  amount: null, date: new Date().toISOString().slice(0, 10), month: null, method: null,
  tenantName: null, propertyName: null, title: null, description: null, severity: null,
  label: null, phone: null, rentAmount: null, months: null,
};

function draftFromAction(a: AiAction): ResolvedDraft {
  const p = (a.payload ?? {}) as Record<string, unknown>;
  const kind = INSERT_KINDS[a.type] ?? "payment";
  const fields: DraftFields = { ...nullFields };
  if (a.type === "record_payment") {
    fields.amount = typeof p.amount === "number" ? p.amount : null;
    fields.month = typeof p.month === "string" && /^\d{4}-\d{2}$/.test(p.month) ? p.month : null;
    fields.method = typeof p.method === "string" ? p.method : "CASH";
    fields.tenantName = typeof p.tenantName === "string" ? p.tenantName : null;
  } else if (a.type === "create_incident") {
    fields.title = typeof p.title === "string" ? p.title : null;
    fields.description = typeof p.description === "string" ? p.description : null;
    fields.severity = typeof p.severity === "string" ? p.severity : "MEDIUM";
    fields.propertyName = typeof p.propertyName === "string" ? p.propertyName : null;
  } else if (a.type === "create_expense") {
    fields.label = typeof p.label === "string" ? p.label : null;
    fields.amount = typeof p.amount === "number" ? p.amount : null;
    fields.propertyName = typeof p.propertyName === "string" ? p.propertyName : null;
  } else if (a.type === "create_tenant") {
    fields.tenantName = typeof p.name === "string" ? p.name : null;
    fields.phone = typeof p.phone === "string" ? p.phone : null;
  } else if (a.type === "create_lease") {
    fields.propertyName = typeof p.propertyName === "string" ? p.propertyName : null;
    fields.tenantName = typeof p.tenantName === "string" ? p.tenantName : null;
    fields.rentAmount = typeof p.rentAmount === "number" ? p.rentAmount : null;
    fields.months = typeof p.months === "number" ? p.months : 12;
  }
  return { id: "ai-action", kind, raw: a.label, confidence: 1, fields, ids: {}, resolved: {}, missing: [] };
}

/** Corps de la requête d'insertion — mêmes routes que la vue Voix. */
function buildInsert(d: ResolvedDraft): { route: string; body: Record<string, unknown> } | null {
  const f = d.fields;
  const today = new Date().toISOString().slice(0, 10);
  if (d.kind === "payment") {
    const body: Record<string, unknown> = {
      amount: f.amount, method: f.method ?? "CASH", date: today,
      invoiceType: "RECEIPT", reference: "Assistant IA", notes: d.raw.slice(0, 500),
    };
    if (d.ids.dueIds?.length) body.dueIds = d.ids.dueIds;
    else if (d.ids.leaseId) body.leaseId = d.ids.leaseId;
    else if (d.ids.propertyId) body.propertyId = d.ids.propertyId;
    else return null; // aucun tiers identifiable
    return { route: "/api/payments", body };
  }
  if (d.kind === "incident") {
    return {
      route: "/api/incidents",
      body: { title: f.title, description: f.description, severity: f.severity ?? "MEDIUM", propertyId: d.ids.propertyId, reportedAt: today },
    };
  }
  if (d.kind === "expense") {
    return {
      route: "/api/tx",
      body: { type: "OUT", label: f.label, amount: f.amount, category: "OTHER", date: today, propertyId: d.ids.propertyId, notes: "Assistant IA" },
    };
  }
  if (d.kind === "tenant") {
    return { route: "/api/tenants", body: { name: f.tenantName, phone: f.phone } };
  }
  if (d.kind === "lease") {
    const start = new Date();
    const end = new Date(start.getTime());
    end.setMonth(end.getMonth() + (f.months ?? 12));
    return {
      route: "/api/leases",
      body: {
        propertyId: d.ids.propertyId, tenantId: d.ids.tenantId,
        startDate: start.toISOString(), endDate: end.toISOString(),
        rentAmount: f.rentAmount, frequency: "MONTHLY", dueDay: 1,
      },
    };
  }
  return null;
}

interface PendingInsert {
  mi: number; // index du message
  ai: number; // index de l'action
  action: AiAction;
  resolved: ResolvedDraft;
  busy: boolean;
}

export function AiView() {
  const seed = useApp((s) => s.aiSeed);
  const setView = useApp((s) => s.setView);
  const online = useOnline();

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

  const [insert, setInsert] = React.useState<PendingInsert | null>(null);

  const runAction = async (a: AiAction, mi: number, ai: number) => {
    if (a.type === "open_view") {
      const v = typeof a.payload?.view === "string" ? a.payload.view : null;
      const target = (v && VIEW_KEYS.includes(v as ViewKey) ? v : resolveView(a.label)) as ViewKey | null;
      if (target) setView(target); // navigation neutre si aucun écran ne correspond
      return;
    }
    const kind = INSERT_KINDS[a.type];
    if (!kind) {
      toast.info("Cette action n'est pas exécutable automatiquement.");
      return;
    }
    // Résolution des noms du LLM contre le miroir local, puis confirmation
    const [resolved] = await resolveDrafts([draftFromAction(a)]);
    setInsert({ mi, ai, action: a, resolved, busy: false });
  };

  const executeInsert = async () => {
    if (!insert || insert.busy) return;
    const { mi, ai, resolved } = insert;
    const built = buildInsert(resolved);
    if (!built) {
      toast.error("Impossible d'identifier le tiers concerné — utilisez la vue Voix ou les fiches dédiées.");
      return;
    }
    setInsert({ ...insert, busy: true });
    try {
      const r = await apiPost<{ invoiceNumber?: string; id?: string; duesCreated?: number }>(built.route, built.body);
      const detail = r?.invoiceNumber
        ? `Quittance ${r.invoiceNumber} émise`
        : resolved.kind === "lease" && r?.duesCreated != null
          ? `Bail créé — ${r.duesCreated} échéances générées`
          : "Enregistré";
      toast.success(`${KIND_LABEL[insert.action.type] ?? "Action"} : ${detail}`);
      // Retire l'action du message : elle a été exécutée
      setMessages((ms) =>
        ms.map((m, i) =>
          i === mi && m.actions ? { ...m, actions: m.actions.filter((_, j) => j !== ai) } : m
        )
      );
      setInsert(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "L'enregistrement a échoué");
      setInsert((p) => (p ? { ...p, busy: false } : null));
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Assistant IA"
        subtitle="Il propose, vous validez — chaque action financière requiert votre confirmation."
      />

      {!online && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-warning/40 bg-warning/10 px-4 py-2.5 text-[13px]">
          <span>
            <strong>Hors ligne</strong> — la conversation IA nécessite une connexion, mais la dictée
            vocale (encaissements, interventions, dépenses) reste pleinement disponible.
          </span>
          <Button variant="outline" size="sm" onClick={() => setView("voice")}>
            Ouvrir la dictée vocale
          </Button>
        </div>
      )}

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
                            <Button key={j} variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => void runAction(a, i, j)}>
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

      {/* Confirmation d'une action d'insertion */}
      <Dialog open={insert !== null} onOpenChange={(o) => (!o ? setInsert(null) : undefined)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Confirmer l'insertion</DialogTitle>
            <DialogDescription>
              {insert ? `${KIND_LABEL[insert.action.type] ?? insert.action.type} proposée par l'assistant — vérifiez chaque donnée.` : ""}
            </DialogDescription>
          </DialogHeader>
          {insert && (
            <div className="space-y-1.5 text-[13.5px]">
              {insert.resolved.fields.amount != null && (
                <p><span className="text-muted-foreground">Montant :</span> {insert.resolved.fields.amount.toLocaleString("fr-FR")} GNF</p>
              )}
              {insert.resolved.fields.tenantName && (
                <p><span className="text-muted-foreground">Locataire :</span> {insert.resolved.fields.tenantName}</p>
              )}
              {insert.resolved.fields.label && (
                <p><span className="text-muted-foreground">Libellé :</span> {insert.resolved.fields.label}</p>
              )}
              {insert.resolved.fields.title && (
                <p><span className="text-muted-foreground">Intitulé :</span> {insert.resolved.fields.title}</p>
              )}
              {insert.resolved.fields.rentAmount != null && (
                <p><span className="text-muted-foreground">Loyer :</span> {insert.resolved.fields.rentAmount.toLocaleString("fr-FR")} GNF / mois</p>
              )}
              {insert.resolved.fields.month && (
                <p><span className="text-muted-foreground">Période :</span> {insert.resolved.fields.month}</p>
              )}
              {insert.resolved.resolved.tenantName && (
                <p className="text-[12.5px] text-muted-foreground">Reconnu : {insert.resolved.resolved.tenantName}</p>
              )}
              {insert.resolved.resolved.propertyName && (
                <p className="text-[12.5px] text-muted-foreground">Bien : {insert.resolved.resolved.propertyName}</p>
              )}
              {insert.resolved.kind === "payment" &&
                !insert.resolved.ids.leaseId &&
                !insert.resolved.ids.propertyId &&
                !insert.resolved.ids.dueIds?.length && (
                  <p className="text-[12.5px] text-destructive">
                    Locataire ou bien non identifié — l'insertion est bloquée. Précisez le nom ou
                    passez par la vue Voix.
                  </p>
                )}
              {insert.resolved.kind === "lease" &&
                (!insert.resolved.ids.propertyId || !insert.resolved.ids.tenantId) && (
                  <p className="text-[12.5px] text-destructive">
                    Bien ou locataire non identifié — créez-les d'abord.
                  </p>
                )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setInsert(null)} disabled={insert?.busy}>
              Annuler
            </Button>
            <Button onClick={() => void executeInsert()} disabled={insert?.busy}>
              {insert?.busy ? <Loader2 className="size-4 animate-spin" /> : null}
              Confirmer et enregistrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
