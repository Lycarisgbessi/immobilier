"use client";

// ————— Vue « Voix » — dictée hors ligne, fiches à valider, insertion directe —————
// Hors connexion : parler → transcription LOCALE (Whisper dans le navigateur)
// → fiches structurées → validation → écritures locales (quittance, Tx, sync
// en attente). En connexion : identique + l'Assistant IA reste disponible.
// Aucun audio ne quitte l'appareil.

import * as React from "react";
import { toast } from "sonner";
import { useOnline } from "@reactuses/core";
import { apiGet, apiPost } from "@/lib/client";
import { tables, type VoiceJournalEntry } from "@/lib/offline/db";
import { parseDictation, type DraftFields, type DraftKind } from "@/lib/voice/parse";
import { resolveDrafts, type ResolvedDraft } from "@/lib/voice/resolve";
import { useVoiceEngine } from "@/lib/voice/use-voice-engine";
import {
  PageHeader, SectionCard, Field, inputCls, ProgressLux, StatusBadge, useCanWrite,
} from "@/components/app/ui/bits";
import { Button } from "@/components/ui/button";
import {
  Mic, Square, Loader2, Download, CheckCircle2, TriangleAlert, AudioLines, History,
} from "lucide-react";
import { cn } from "@/lib/utils";

type CardStatus = "pending" | "saving" | "done" | "error";

interface Card extends ResolvedDraft {
  status: CardStatus;
  result?: string;
  edited: DraftFields; // champs corrigibles avant validation
  leasePick?: string;  // bail choisi manuellement (liste déroulante)
}

interface Options {
  tenants: { id: string; name: string }[];
  properties: { id: string; name: string }[];
  leases: { id: string; label: string; propertyId: string; tenantId: string }[];
}

const KIND_LABEL: Record<DraftKind, string> = {
  payment: "Paiement de loyer",
  incident: "Intervention",
  expense: "Dépense",
  tenant: "Nouveau locataire",
  lease: "Nouveau bail",
};

const METHODS: { value: string; label: string }[] = [
  { value: "CASH", label: "Espèces" },
  { value: "TRANSFER", label: "Virement" },
  { value: "MOBILE_MONEY", label: "Mobile Money" },
  { value: "CHECK", label: "Chèque" },
];

const SEVERITIES: { value: string; label: string }[] = [
  { value: "LOW", label: "Faible" },
  { value: "MEDIUM", label: "Moyenne" },
  { value: "HIGH", label: "Élevée" },
  { value: "URGENT", label: "Urgente" },
];

export function VoiceView() {
  const online = useOnline();
  const canWrite = useCanWrite();
  const { engine, ensureLoaded, transcribe } = useVoiceEngine();

  const [recording, setRecording] = React.useState(false);
  const [elapsed, setElapsed] = React.useState(0);
  const [transcribing, setTranscribing] = React.useState(false);
  const [transcript, setTranscript] = React.useState("");
  const [cards, setCards] = React.useState<Card[]>([]);
  const [journal, setJournal] = React.useState<VoiceJournalEntry[]>([]);
  const [opts, setOpts] = React.useState<Options>({ tenants: [], properties: [], leases: [] });

  const recRef = React.useRef<MediaRecorder | null>(null);
  const chunksRef = React.useRef<Blob[]>([]);
  const streamRef = React.useRef<MediaStream | null>(null);
  const timerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const entryRef = React.useRef<number | null>(null); // id journal de la dictée en cours

  // ── Chargement : listes pour les fiches + historique ──
  React.useEffect(() => {
    void (async () => {
      try {
        const [t, p, l] = await Promise.all([
          apiGet<{ tenants?: { id: string; name: string }[] }>("/api/tenants"),
          apiGet<{ properties?: { id: string; name: string }[] }>("/api/properties"),
          apiGet<{ leases?: { id: string; tenantName?: string; propertyName?: string; propertyId?: string; tenantId?: string }[] }>("/api/leases?status=ACTIVE"),
        ]);
        setOpts({
          tenants: t.tenants ?? [],
          properties: p.properties ?? [],
          leases: (l.leases ?? []).map((x) => ({
            id: x.id,
            propertyId: x.propertyId ?? "",
            tenantId: x.tenantId ?? "",
            label: [x.tenantName, x.propertyName].filter(Boolean).join(" — ") || x.id,
          })),
        });
      } catch {
        /* miroir pas prêt : fiches sans listes (saisie manuelle) */
      }
      void refreshJournal();
    })();
  }, []);

  const refreshJournal = React.useCallback(async () => {
    try {
      const rows = await tables.voiceJournal.toArray();
      rows.sort((a, b) => b.at.localeCompare(a.at));
      setJournal(rows.slice(0, 10));
    } catch {
      /* table pas encore à v3 */
    }
  }, []);

  // ── Enregistrement ──
  const startRec = async () => {
    if (recording) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      toast.error("Micro indisponible ou refusé — autorisez le microphone pour dicter.");
      return;
    }
    streamRef.current = stream;
    chunksRef.current = [];
    let mr: MediaRecorder;
    try {
      mr = new MediaRecorder(stream);
    } catch {
      toast.error("L'enregistrement audio n'est pas pris en charge par ce navigateur.");
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    mr.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    mr.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunksRef.current, { type: mr.mimeType || "audio/webm" });
      if (blob.size > 2_000) void doTranscribe(blob);
      else toast.info("Enregistrement trop court — réessayez.");
    };
    mr.start();
    recRef.current = mr;
    setRecording(true);
    setElapsed(0);
    timerRef.current = setInterval(() => setElapsed((s) => s + 1), 1000);
  };

  const stopRec = () => {
    recRef.current?.stop();
    recRef.current = null;
    setRecording(false);
    if (timerRef.current) clearInterval(timerRef.current);
  };

  const doTranscribe = async (blob: Blob) => {
    setTranscribing(true);
    try {
      const text = await transcribe(blob);
      if (!text) {
        toast.info("Aucune parole détectée dans l'enregistrement.");
        return;
      }
      setTranscript(text);
      await analyze(text);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "La transcription a échoué.");
    } finally {
      setTranscribing(false);
    }
  };

  // ── Analyse : parse → résolution → fiches ──
  const analyze = async (text: string) => {
    const drafts = parseDictation(text);
    const resolved = await resolveDrafts(drafts);
    setCards(resolved.map((r) => ({ ...r, status: "pending" as const, edited: { ...r.fields } })));
    entryRef.current = null;
    if (resolved.length === 0) {
      toast.info("Aucune action reconnue — corrigez la transcription puis réanalysez.");
    } else {
      try {
        const id = await tables.voiceJournal.add({
          at: new Date().toISOString(),
          transcript: text,
          kind: resolved.length > 1 ? "mixed" : resolved[0].kind,
          validated: 0,
          total: resolved.length,
          results: [],
        });
        entryRef.current = id;
        void refreshJournal();
      } catch {
        /* journal local indisponible : la dictée reste utilisable */
      }
    }
  };

  // ── Validation d'une fiche → insertion (locale si hors ligne) ──
  const validateCard = async (idx: number) => {
    const card = cards[idx];
    if (!card || card.status === "saving" || card.status === "done") return;
    setCards((cs) => cs.map((c, i) => (i === idx ? { ...c, status: "saving" as const } : c)));
    const f = card.edited;
    try {
      let result = "";
      if (card.kind === "payment") {
        const leaseId = card.leasePick ?? card.ids.leaseId;
        const body: Record<string, unknown> = {
          amount: f.amount,
          method: f.method ?? "CASH",
          date: f.date,
          invoiceType: "RECEIPT",
          reference: "Dictée vocale",
          notes: card.raw.slice(0, 500),
        };
        if (card.ids.dueIds?.length) body.dueIds = card.ids.dueIds;
        else if (leaseId) body.leaseId = leaseId;
        else if (card.ids.propertyId) body.propertyId = card.ids.propertyId;
        const r = await apiPost<{ invoiceNumber?: string }>("/api/payments", body);
        result = r.invoiceNumber ? `Quittance ${r.invoiceNumber} émise` : "Encaissement enregistré";
      } else if (card.kind === "incident") {
        const r = await apiPost<{ id: string }>("/api/incidents", {
          title: f.title,
          description: f.description,
          severity: f.severity ?? "MEDIUM",
          propertyId: card.ids.propertyId,
          reportedAt: f.date,
        });
        result = `Intervention enregistrée (${r.id.slice(0, 6)}…)`;
      } else if (card.kind === "expense") {
        const r = await apiPost<{ id: string }>("/api/tx", {
          type: "OUT",
          label: f.label,
          amount: f.amount,
          category: "OTHER",
          date: f.date,
          propertyId: card.ids.propertyId,
          notes: "Dictée vocale",
        });
        result = `Dépense enregistrée (${r.id.slice(0, 6)}…)`;
      } else if (card.kind === "tenant") {
        const r = await apiPost<{ id: string }>("/api/tenants", {
          name: f.tenantName,
          phone: f.phone,
        });
        result = "Locataire créé";
      } else {
        // bail : dates déduites de la durée dictée (défaut 12 mois)
        const start = new Date();
        const months = f.months ?? 12;
        const end = new Date(start.getTime());
        end.setMonth(end.getMonth() + months);
        const leaseId = card.leasePick; // non utilisé ici — création, pas sélection
        void leaseId;
        const r = await apiPost<{ id: string; duesCreated?: number }>("/api/leases", {
          propertyId: card.ids.propertyId,
          tenantId: card.ids.tenantId,
          startDate: start.toISOString(),
          endDate: end.toISOString(),
          rentAmount: f.rentAmount,
          frequency: "MONTHLY",
          dueDay: 1,
        });
        result = `Bail créé — ${r.duesCreated ?? "?"} échéances générées`;
      }
      setCards((cs) => cs.map((c, i) => (i === idx ? { ...c, status: "done" as const, result } : c)));
      toast.success(`${KIND_LABEL[card.kind]} : ${result}`);
      if (entryRef.current != null) {
        const id = entryRef.current;
        try {
          const entry = await tables.voiceJournal.get(id);
          if (entry) {
            await tables.voiceJournal.update(id, {
              validated: entry.validated + 1,
              results: [...entry.results, `${KIND_LABEL[card.kind]} — ${result}`],
            });
            void refreshJournal();
          }
        } catch {
          /* journal indisponible */
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Échec de l'enregistrement";
      setCards((cs) => cs.map((c, i) => (i === idx ? { ...c, status: "error" as const, result: msg } : c)));
      toast.error(msg);
    }
  };

  const editField = (idx: number, patch: Partial<DraftFields>) => {
    setCards((cs) => cs.map((c, i) => (i === idx ? { ...c, edited: { ...c.edited, ...patch } } : c)));
  };
  const pickLease = (idx: number, leaseId: string) => {
    setCards((cs) => cs.map((c, i) => (i === idx ? { ...c, leasePick: leaseId || undefined } : c)));
  };

  const mmss = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Voix"
        subtitle="Dictez vos encaissements, interventions et dépenses — tout est transcrit et enregistré sur cet appareil, même sans connexion."
      />

      {/* Bandeau d'état réseau */}
      <div
        className={cn(
          "flex items-center gap-2.5 rounded-[10px] border px-4 py-2.5 text-[13px]",
          online ? "border-primary/30 bg-primary/5" : "border-warning/40 bg-warning/10"
        )}
      >
        <AudioLines className={cn("size-4 shrink-0", online ? "text-primary" : "text-warning")} />
        {online ? (
          <span>
            <strong>En ligne</strong> — la dictée fonctionne aussi ; l&apos;Assistant IA conversationnel
            reste disponible dans son onglet.
          </span>
        ) : (
          <span>
            <strong>Hors ligne — mode dictée.</strong> Transcription et écritures sont locales ; tout est
            synchronisé automatiquement au retour du réseau.
          </span>
        )}
      </div>

      {/* Modèle de transcription */}
      <SectionCard
        title="Modèle de transcription"
        subtitle="Whisper medium — exécuté intégralement sur cet appareil, aucun audio envoyé sur Internet"
      >
        {engine.status === "ready" ? (
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="size-4 text-success" />
            <span className="text-[13.5px]">Modèle prêt — la dictée fonctionne avec ou sans connexion.</span>
          </div>
        ) : engine.status === "loading" ? (
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-[13.5px]">
              <Loader2 className="size-4 animate-spin text-primary" />
              Téléchargement du modèle… {Math.round(engine.progress * 100)} %
            </p>
            <ProgressLux value={engine.progress} />
            <p className="text-[12px] text-muted-foreground">
              Une seule fois (~250 Mo). Ensuite, plus jamais besoin de connexion pour dicter.
            </p>
          </div>
        ) : engine.status === "error" ? (
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-[13.5px] text-destructive">
              <TriangleAlert className="size-4" /> {engine.error}
            </p>
            <Button variant="outline" size="sm" onClick={() => void ensureLoaded()}>Réessayer</Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" className="gap-1.5" onClick={() => void ensureLoaded()} disabled={!online}>
              <Download className="size-4" />
              Télécharger le modèle (~250 Mo)
            </Button>
            <p className="text-[12.5px] text-muted-foreground">
              {online
                ? "Téléchargement unique — nécessaire avant la première dictée."
                : "Connexion requise une seule fois pour récupérer le modèle."}
            </p>
          </div>
        )}
      </SectionCard>

      {/* Enregistrement */}
      <SectionCard title="Dictée" subtitle="Une phrase par action — « le locataire Diallo a payé 750 000 GNF pour mars »">
        <div className="flex flex-col items-center gap-3 py-2">
          {recording ? (
            <button
              onClick={stopRec}
              aria-label="Arrêter l'enregistrement"
              className="flex size-20 items-center justify-center rounded-full bg-destructive text-white shadow-lg transition-transform hover:scale-105"
            >
              <Square className="size-7" />
            </button>
          ) : (
            <button
              onClick={() => void startRec()}
              disabled={transcribing}
              aria-label="Démarrer la dictée"
              className={cn(
                "flex size-20 items-center justify-center rounded-full bg-primary text-white shadow-lg transition-transform hover:scale-105",
                transcribing && "opacity-50"
              )}
            >
              <Mic className="size-8" />
            </button>
          )}
          <p className="text-[13px] text-muted-foreground">
            {recording
              ? `Enregistrement… ${mmss} — appuyez pour arrêter`
              : transcribing
                ? "Transcription locale en cours…"
                : "Appuyez et parlez"}
          </p>
        </div>

        {transcript && (
          <div className="mt-4 space-y-3">
            <Field label="Transcription (modifiable)" >
              <textarea
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                rows={3}
                className={cn(inputCls, "min-h-[72px] resize-y py-2")}
              />
            </Field>
            <Button variant="outline" size="sm" onClick={() => void analyze(transcript)}>
              Réanalyser
            </Button>
          </div>
        )}
      </SectionCard>

      {/* Fiches détectées */}
      {cards.length > 0 && (
        <SectionCard
          title="Fiches détectées"
          subtitle="Chaque fiche est soumise à votre validation avant insertion"
        >
          <div className="space-y-4">
            {cards.map((c, i) => (
              <div
                key={c.id}
                className={cn(
                  "rounded-[10px] border p-4",
                  c.status === "done" && "border-success/40 bg-success/5",
                  c.status === "error" && "border-destructive/40 bg-destructive/5"
                )}
              >
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StatusBadge label={KIND_LABEL[c.kind]} tone={c.kind === "payment" ? "success" : c.kind === "incident" ? "warning" : "neutral"} />
                    {c.status === "done" && <CheckCircle2 className="size-4 text-success" />}
                    {c.status === "error" && <TriangleAlert className="size-4 text-destructive" />}
                  </div>
                  {c.result && <span className="text-[12px] text-muted-foreground">{c.result}</span>}
                </div>

                {/* Champs par type */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {(c.kind === "payment" || c.kind === "expense") && (
                    <Field label="Montant (GNF)" required>
                      <input
                        type="number"
                        value={c.edited.amount ?? ""}
                        onChange={(e) => editField(i, { amount: e.target.value ? Number(e.target.value) : null })}
                        className={inputCls}
                      />
                    </Field>
                  )}
                  {c.kind === "payment" && (
                    <>
                      <Field label="Période visée" optional>
                        <input
                          type="month"
                          value={c.edited.month ?? ""}
                          onChange={(e) => editField(i, { month: e.target.value || null })}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="Mode" optional>
                        <select
                          value={c.edited.method ?? "CASH"}
                          onChange={(e) => editField(i, { method: e.target.value })}
                          className={inputCls}
                        >
                          {METHODS.map((m) => (
                            <option key={m.value} value={m.value}>{m.label}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Bail concerné" hint={c.missing.some((m) => m.includes("baux")) ? "Plusieurs baux — choisissez" : undefined}>
                        <select
                          value={c.leasePick ?? c.ids.leaseId ?? ""}
                          onChange={(e) => pickLease(i, e.target.value)}
                          className={inputCls}
                        >
                          <option value="">— choisir —</option>
                          {opts.leases.map((l) => (
                            <option key={l.id} value={l.id}>{l.label}</option>
                          ))}
                        </select>
                      </Field>
                    </>
                  )}
                  {(c.kind === "payment" || c.kind === "expense" || c.kind === "incident") && (
                    <Field label="Date">
                      <input
                        type="date"
                        value={c.edited.date ?? ""}
                        onChange={(e) => editField(i, { date: e.target.value || null })}
                        className={inputCls}
                      />
                    </Field>
                  )}
                  {c.kind === "incident" && (
                    <>
                      <Field label="Intitulé" required>
                        <input
                          value={c.edited.title ?? ""}
                          onChange={(e) => editField(i, { title: e.target.value || null })}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="Gravité">
                        <select
                          value={c.edited.severity ?? "MEDIUM"}
                          onChange={(e) => editField(i, { severity: e.target.value })}
                          className={inputCls}
                        >
                          {SEVERITIES.map((s) => (
                            <option key={s.value} value={s.value}>{s.label}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Bien concerné" optional>
                        <select
                          value={c.ids.propertyId ?? ""}
                          onChange={(e) => setCards((cs) => cs.map((x, j) => (j === i ? { ...x, ids: { ...x.ids, propertyId: e.target.value || undefined } } : x)))}
                          className={inputCls}
                        >
                          <option value="">— aucun —</option>
                          {opts.properties.map((p) => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                          ))}
                        </select>
                      </Field>
                    </>
                  )}
                  {c.kind === "expense" && (
                    <Field label="Libellé" required>
                      <input
                        value={c.edited.label ?? ""}
                        onChange={(e) => editField(i, { label: e.target.value || null })}
                        className={inputCls}
                      />
                    </Field>
                  )}
                  {c.kind === "tenant" && (
                    <>
                      <Field label="Nom du locataire" required>
                        <input
                          value={c.edited.tenantName ?? ""}
                          onChange={(e) => editField(i, { tenantName: e.target.value || null })}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="Téléphone" optional>
                        <input
                          value={c.edited.phone ?? ""}
                          onChange={(e) => editField(i, { phone: e.target.value || null })}
                          className={inputCls}
                        />
                      </Field>
                    </>
                  )}
                  {c.kind === "lease" && (
                    <>
                      <Field label="Bien" required>
                        <select
                          value={c.ids.propertyId ?? ""}
                          onChange={(e) => setCards((cs) => cs.map((x, j) => (j === i ? { ...x, ids: { ...x.ids, propertyId: e.target.value || undefined } } : x)))}
                          className={inputCls}
                        >
                          <option value="">— choisir —</option>
                          {opts.properties.map((p) => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Locataire" required hint="Créez d'abord le locataire si besoin (fiche « Nouveau locataire »)">
                        <select
                          value={c.ids.tenantId ?? ""}
                          onChange={(e) => setCards((cs) => cs.map((x, j) => (j === i ? { ...x, ids: { ...x.ids, tenantId: e.target.value || undefined } } : x)))}
                          className={inputCls}
                        >
                          <option value="">— choisir —</option>
                          {opts.tenants.map((t) => (
                            <option key={t.id} value={t.id}>{t.name}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Loyer mensuel (GNF)" required>
                        <input
                          type="number"
                          value={c.edited.rentAmount ?? ""}
                          onChange={(e) => editField(i, { rentAmount: e.target.value ? Number(e.target.value) : null })}
                          className={inputCls}
                        />
                      </Field>
                      <Field label="Durée (mois)">
                        <input
                          type="number"
                          value={c.edited.months ?? 12}
                          onChange={(e) => editField(i, { months: e.target.value ? Number(e.target.value) : 12 })}
                          className={inputCls}
                        />
                      </Field>
                    </>
                  )}
                </div>

                {/* Échéance résolue */}
                {c.ids.dueIds?.length ? (
                  <p className="mt-2 text-[12px] text-muted-foreground">
                    {c.resolved.monthCount} échéance(s) visée(s) — imputation la plus ancienne d&apos;abord.
                  </p>
                ) : null}
                {c.resolved.tenantName || c.resolved.propertyName ? (
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    Reconnu : {[c.resolved.tenantName, c.resolved.propertyName].filter(Boolean).join(" · ")}
                  </p>
                ) : null}

                {/* Manques + action */}
                {c.missing.length > 0 && c.status !== "done" && (
                  <p className="mt-2 flex items-start gap-1.5 text-[12px] text-warning">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                    À compléter : {c.missing.join(", ")}
                  </p>
                )}
                <div className="mt-3 flex justify-end">
                  <Button
                    size="sm"
                    disabled={
                      !canWrite ||
                      c.status === "saving" ||
                      c.status === "done" ||
                      c.missing.some((m) => !m.includes("Plusieurs baux"))
                    }
                    onClick={() => void validateCard(i)}
                  >
                    {c.status === "saving" ? <Loader2 className="size-4 animate-spin" /> : null}
                    Valider et enregistrer
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      {/* Historique local */}
      {journal.length > 0 && (
        <SectionCard title="Historique des dictées" subtitle="Journal conservé uniquement sur cet appareil">
          <div className="space-y-2.5">
            {journal.map((j) => (
              <div key={j.id} className="rounded-[8px] border px-3.5 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[12px] text-muted-foreground">
                    {new Date(j.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}
                  </span>
                  <StatusBadge
                    label={`${j.validated}/${j.total} enregistrée(s)`}
                    tone={j.validated === j.total ? "success" : "warning"}
                  />
                </div>
                <p className="mt-1 line-clamp-2 text-[13px] text-muted-foreground">{j.transcript}</p>
                {j.results.length > 0 && (
                  <p className="mt-1 text-[12px]">{j.results.join(" · ")}</p>
                )}
              </div>
            ))}
          </div>
        </SectionCard>
      )}
    </div>
  );
}
