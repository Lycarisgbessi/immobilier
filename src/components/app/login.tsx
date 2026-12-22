"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { Moon, Sun, ArrowRight, ArrowLeft, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { apiPost } from "@/lib/client";
import { inputCls, Field } from "./ui/bits";
import { Button } from "@/components/ui/button";

const DEMO_ACCOUNTS = [
  { email: "admin@kagna.gn", label: "Aïssatou Diallo — Administrateur" },
  { email: "gestion@kagna.gn", label: "Mamadou Camara — Gestionnaire" },
  { email: "compta@kagna.gn", label: "Fatoumata Barry — Comptable" },
];

/** Modes de l'écran d'accès : connexion, demande de code, réinitialisation par code. */
type LoginMode = "login" | "forgot" | "reset" | "signup";

const btnPrimaryCls =
  "flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary text-[14px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60";
const btnOutlineCls =
  "flex h-10 w-full items-center justify-center gap-2 rounded-md border bg-background text-[14px] font-medium transition-colors hover:bg-secondary disabled:opacity-60";
const linkCls =
  "text-[13px] text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline";

export function Login({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [email, setEmail] = React.useState("admin@kagna.gn");
  const [password, setPassword] = React.useState("demo2026");
  const [busy, setBusy] = React.useState(false);
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  /* Navigation interne : connexion ↔ mot de passe oublié ↔ code de réinitialisation */
  const [mode, setMode] = React.useState<LoginMode>("login");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiPost("/api/auth/login", { email, password });
      toast.success("Connexion réussie");
      onLoggedIn();
      // Miroir offline en arrière-plan : JWT, session locale, téléchargement
      // complet au premier login, incrémental ensuite. Non bloquant.
      void import("@/lib/offline/sync").then((m) => m.initSessionMirror(email, password));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Connexion impossible");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen bg-background">
      {/* Panneau d'ambiance */}
      <aside
        className="relative hidden w-[46%] flex-col justify-between overflow-hidden bg-secondary bg-cover bg-center lg:flex"
        style={{ backgroundImage: "url(/photos/ambiance.jpg)" }}
        aria-hidden
      >
        <div className="absolute inset-0 bg-gradient-to-t from-[#141210]/85 via-[#141210]/35 to-[#141210]/10" />
        <div className="relative z-10 p-10 text-[#F5F1E8]">
          <p className="font-display text-[22px] tracking-wide">Domaine</p>
        </div>
        <div className="relative z-10 p-10 text-[#F5F1E8]">
          <p className="font-display text-[34px] leading-[1.2] font-medium">
            Chaque bien, son histoire,
            <br />
            sa valeur, en toute clarté.
          </p>
          <p className="mt-3 max-w-md text-[14px] leading-relaxed text-[#D8D2C4]">
            Documents, coûts, loyers, rentabilité et comptabilité — centralisés,
            avec un assistant intelligent à vos côtés.
          </p>
          <div className="mt-8 h-px w-24 bg-[#C9A66B]/70" />
          <p className="mt-4 text-[12px] uppercase tracking-[0.14em] text-[#B9B2A2]">
            Gestion patrimoniale · Conakry
          </p>
        </div>
      </aside>

      {/* Formulaire */}
      <main className="flex flex-1 items-center justify-center px-6">
        <div className="w-full max-w-[400px] lux-fade">
          <div className="mb-8 flex items-start justify-between">
            <div className="flex items-center gap-3">
              <div className="flex size-11 items-center justify-center rounded-[10px] bg-primary font-display text-[19px] font-semibold text-primary-foreground">
                D
              </div>
              <div>
                <p className="font-display text-[21px] font-medium leading-tight">Domaine</p>
                <p className="text-[12px] text-muted-foreground">Gestion immobilière &amp; IA</p>
              </div>
            </div>
            {mounted && (
              <button
                onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
                className="flex size-8 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-secondary"
                aria-label="Basculer le thème"
              >
                {resolvedTheme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </button>
            )}
          </div>

          {mode === "login" && (
            <div key="login" className="lux-fade">
              <h1 className="font-display text-[28px] font-medium">Connexion</h1>
              <p className="mt-1 text-[13.5px] text-muted-foreground">
                Accédez à votre espace de gestion.
              </p>

              <form onSubmit={submit} className="mt-7 space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="email" className="text-[13px] font-medium">
                    Adresse e-mail
                  </label>
                  <input
                    id="email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={inputCls}
                    autoComplete="email"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="password" className="text-[13px] font-medium">
                    Mot de passe
                  </label>
                  <input
                    id="password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={inputCls}
                    autoComplete="current-password"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className={btnPrimaryCls}
                >
                  {busy && <Loader2 className="size-4 animate-spin" />}
                  Se connecter
                </button>
              </form>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <button
                  type="button"
                  onClick={() => setMode("forgot")}
                  className={linkCls}
                  data-testid="link-forgot"
                >
                  Mot de passe oublié&nbsp;?
                </button>
                <button
                  type="button"
                  onClick={() => setMode("reset")}
                  className={linkCls}
                  data-testid="link-reset"
                >
                  J&apos;ai un code de réinitialisation
                </button>
              </div>

              <div className="mt-3 text-center">
                <button
                  type="button"
                  onClick={() => setMode("signup")}
                  className={linkCls}
                  data-testid="link-signup"
                >
                  Nouvelle agence&nbsp;? Créer un compte d&apos;essai
                </button>
              </div>

              <div className="mt-8 rounded-[10px] border bg-card p-4">
                <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                  Comptes de démonstration
                </p>
                <ul className="mt-2.5 space-y-1.5">
                  {DEMO_ACCOUNTS.map((a) => (
                    <li key={a.email}>
                      <button
                        onClick={() => {
                          setEmail(a.email);
                          setPassword("demo2026");
                        }}
                        className="group flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[13px] transition-colors hover:bg-secondary"
                      >
                        <span>
                          {a.label}
                          <span className="ml-2 text-[11px] text-muted-foreground">{a.email}</span>
                        </span>
                        <ArrowRight className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="mt-2.5 text-[12px] text-muted-foreground">
                  Mot de passe commun : <code className="rounded bg-secondary px-1 py-0.5 text-[11px]">demo2026</code>
                </p>
              </div>
            </div>
          )}

          {mode === "forgot" && (
            <ForgotPasswordView
              key="forgot"
              defaultEmail={email}
              onBack={() => setMode("login")}
              onGotCode={() => setMode("reset")}
            />
          )}

          {mode === "reset" && (
            <ResetPasswordView
              key="reset"
              onBack={() => setMode("login")}
              onDone={() => {
                setMode("login");
                setPassword("");
              }}
            />
          )}

          {mode === "signup" && (
            <SignupView
              key="signup"
              onBack={() => setMode("login")}
              onCreated={() => setMode("login")}
            />
          )}
        </div>
      </main>
    </div>
  );
}

/* ————— Mot de passe oublié : génère un code à usage unique côté agence ————— */
function ForgotPasswordView({
  defaultEmail,
  onBack,
  onGotCode,
}: {
  defaultEmail: string;
  onBack: () => void;
  onGotCode: () => void;
}) {
  const [email, setEmail] = React.useState(defaultEmail);
  const [busy, setBusy] = React.useState(false);
  const [sentMessage, setSentMessage] = React.useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiPost<{ ok: boolean; message?: string }>("/api/auth/forgot", { email });
      setSentMessage(
        res.message ??
          "Si un compte existe pour cette adresse, un code de réinitialisation a été généré."
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Demande impossible");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lux-fade">
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Retour à la connexion
      </button>

      <h1 className="mt-5 font-display text-[28px] font-medium">Mot de passe oublié</h1>
      <p className="mt-1 text-[13.5px] text-muted-foreground">
        Indiquez votre adresse e-mail : un code à usage unique sera généré pour l&apos;agence.
      </p>

      {sentMessage ? (
        <div className="mt-7 space-y-4" role="status">
          <div className="rounded-[10px] border bg-secondary/40 p-4">
            <p className="text-[13.5px] leading-relaxed">{sentMessage}</p>
            <p className="mt-2.5 text-[12.5px] text-muted-foreground">
              Contactez votre agence pour recevoir le code — il est valable 30 minutes.
            </p>
          </div>
          <button type="button" onClick={onBack} className={btnOutlineCls}>
            Retour à la connexion
          </button>
          <button type="button" onClick={onGotCode} className={`${linkCls} block w-full text-center`}>
            J&apos;ai déjà reçu mon code
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-7 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="forgot-email" className="text-[13px] font-medium">
              Adresse e-mail
            </label>
            <input
              id="forgot-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputCls}
              autoComplete="email"
            />
          </div>
          <button type="submit" disabled={busy} className={btnPrimaryCls}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Demander un code
          </button>
          <button type="button" onClick={onBack} className={`${linkCls} block w-full text-center`}>
            Annuler
          </button>
        </form>
      )}
    </div>
  );
}

/* ————— Réinitialisation effective avec le code transmis par l'agence ————— */
function ResetPasswordView({
  onBack,
  onDone,
}: {
  onBack: () => void;
  onDone: () => void;
}) {
  const [token, setToken] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!token.trim()) {
      toast.error("Saisissez le code reçu de votre agence.");
      return;
    }
    if (password.length < 6) {
      toast.error("Le mot de passe doit contenir au moins 6 caractères.");
      return;
    }
    if (password !== confirm) {
      toast.error("Les deux mots de passe ne sont pas identiques.");
      return;
    }
    setBusy(true);
    try {
      await apiPost<{ ok: boolean }>("/api/auth/reset", {
        token: token.trim(),
        password,
      });
      toast.success("Mot de passe réinitialisé — connectez-vous");
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Réinitialisation impossible");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lux-fade">
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" /> Retour à la connexion
      </button>

      <h1 className="mt-5 font-display text-[28px] font-medium">Code de réinitialisation</h1>
      <p className="mt-1 text-[13.5px] text-muted-foreground">
        Saisissez le code transmis par votre agence, puis choisissez un nouveau mot de passe.
      </p>

      <form onSubmit={submit} className="mt-7 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="reset-token" className="text-[13px] font-medium">
            Code de réinitialisation
          </label>
          <input
            id="reset-token"
            required
            value={token}
            onChange={(e) => setToken(e.target.value)}
            className={`${inputCls} font-mono tracking-wide`}
            autoComplete="one-time-code"
            placeholder="Ex. 9f2c7a…"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="reset-password" className="text-[13px] font-medium">
            Nouveau mot de passe
          </label>
          <input
            id="reset-password"
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputCls}
            autoComplete="new-password"
          />
          <p className="text-[12px] text-muted-foreground">6 caractères minimum.</p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="reset-confirm" className="text-[13px] font-medium">
            Confirmer le mot de passe
          </label>
          <input
            id="reset-confirm"
            type="password"
            required
            minLength={6}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={inputCls}
            autoComplete="new-password"
          />
          {confirm.length > 0 && password !== confirm && (
            <p className="text-[12px] text-destructive">Les mots de passe ne sont pas identiques.</p>
          )}
        </div>
        <button type="submit" disabled={busy} className={btnPrimaryCls}>
          {busy && <Loader2 className="size-4 animate-spin" />}
          Réinitialiser le mot de passe
        </button>
        <button type="button" onClick={onBack} className={`${linkCls} block w-full text-center`}>
          Annuler
        </button>
      </form>
    </div>
  );
}

// ————— Inscription d'une nouvelle agence (SaaS hébergé — essai gratuit 14 j) —————
function SignupView({
  onBack,
  onCreated,
}: {
  onBack: () => void;
  onCreated: () => void;
}) {
  const [form, setForm] = React.useState({
    agencyName: "",
    contactName: "",
    email: "",
    password: "",
    confirm: "",
  });
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState<string | null>(null);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.agencyName.trim() || !form.email.trim()) {
      toast.error("Nom d'agence et email sont requis.");
      return;
    }
    if (form.password.length < 8) {
      toast.error("Le mot de passe doit contenir au moins 8 caractères.");
      return;
    }
    if (form.password !== form.confirm) {
      toast.error("Les mots de passe ne correspondent pas.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/saas/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agencyName: form.agencyName.trim(),
          email: form.email.trim(),
          password: form.password,
          contactName: form.contactName.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error ?? "Inscription impossible");
        return;
      }
      setDone(data.agency.trialEndsAt);
      onCreated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erreur d'inscription");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="rounded-[14px] border bg-card p-6 shadow-sm" role="status">
        <h1 className="font-display text-[24px] font-medium">Agence créée</h1>
        <p className="mt-3 text-[13.5px] leading-relaxed text-muted-foreground">
          Votre essai gratuit de 14 jours est actif. Connectez-vous avec votre email
          ({form.email}) et votre mot de passe pour commencer.
        </p>
        <Button className="mt-4 w-full" onClick={onBack}>
          Retour à la connexion
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3.5 rounded-[14px] border bg-card p-6 shadow-sm">
      <h1 className="font-display text-[24px] font-medium">Créer une agence</h1>
      <p className="text-[12.5px] text-muted-foreground">
        Essai gratuit de 14 jours — sans engagement. Vos données sont hébergées en mode cloud.
      </p>
      <Field label="Nom de l'agence" required>
        <input value={form.agencyName} onChange={set("agencyName")} className={inputCls} placeholder="Ex. Immobilière Kagna & Associés" autoFocus />
      </Field>
      <Field label="Personne de contact">
        <input value={form.contactName} onChange={set("contactName")} className={inputCls} placeholder="Nom et prénom" />
      </Field>
      <Field label="Email administrateur" required>
        <input value={form.email} onChange={set("email")} className={inputCls} type="email" placeholder="direction@agence.gn" autoComplete="email" />
      </Field>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Field label="Mot de passe" required hint="8 caractères minimum">
          <input value={form.password} onChange={set("password")} className={inputCls} type="password" autoComplete="new-password" />
        </Field>
        <Field label="Confirmation" required>
          <input value={form.confirm} onChange={set("confirm")} className={inputCls} type="password" autoComplete="new-password" />
        </Field>
      </div>
      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : null}
        {busy ? "Création…" : "Créer mon agence (essai 14 jours)"}
      </Button>
      <button type="button" onClick={onBack} className={linkCls + " mx-auto block"}>
        ← Retour à la connexion
      </button>
    </form>
  );
}
