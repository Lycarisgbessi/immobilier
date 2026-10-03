"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { Moon, Sun, ArrowRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { apiPost } from "@/lib/client";
import { inputCls } from "./ui/bits";

const DEMO_ACCOUNTS = [
  { email: "admin@kagna.gn", label: "Aïssatou Diallo — Administrateur" },
  { email: "gestion@kagna.gn", label: "Mamadou Camara — Gestionnaire" },
  { email: "compta@kagna.gn", label: "Fatoumata Barry — Comptable" },
];

export function Login({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [email, setEmail] = React.useState("admin@kagna.gn");
  const [password, setPassword] = React.useState("demo2026");
  const [busy, setBusy] = React.useState(false);
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiPost("/api/auth/login", { email, password });
      toast.success("Connexion réussie");
      onLoggedIn();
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
              className="flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary text-[14px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {busy && <Loader2 className="size-4 animate-spin" />}
              Se connecter
            </button>
          </form>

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
      </main>
    </div>
  );
}
