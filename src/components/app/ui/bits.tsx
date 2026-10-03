"use client";

// ————— Composants du design system « luxe discret » —————
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { badgeTone, type BadgeTone } from "@/lib/constants";
import { fmtMoney, fmtMoneyShort, fmtPct } from "@/lib/format";
import { apiGet } from "@/lib/client";
import type { FxItem } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ChevronRight } from "lucide-react";

/* ——— Montants ——— */
export function Money({
  value,
  currency,
  colored,
  short,
  className,
  title,
}: {
  value: number | null | undefined;
  currency?: string;
  colored?: boolean;
  short?: boolean;
  className?: string;
  title?: string;
}) {
  const text = short
    ? fmtMoneyShort(value, currency)
    : fmtMoney(value, currency);
  return (
    <span
      title={title ?? (short && value != null ? fmtMoney(value, currency) : undefined)}
      className={cn(
        "tnum whitespace-nowrap",
        colored && value != null && (value >= 0 ? "money-in" : "money-out"),
        className
      )}
    >
      {text}
    </span>
  );
}

export function Percent({
  value,
  className,
}: {
  value: number | null | undefined;
  className?: string;
}) {
  return <span className={cn("tnum", className)}>{fmtPct(value)}</span>;
}

/* ——— Taux de change (devises de l'agence, aide à la lecture) ——— */
/**
 * Taux de change GNF de l'agence (USD, EUR…), via /api/settings.
 * Réservé au personnel : en cas d'erreur ou de 403 (compte propriétaire),
 * repli silencieux sur une liste vide.
 */
export function useFxRates() {
  return useQuery<{ fxRates?: FxItem[] }>({
    queryKey: ["settings"],
    queryFn: () => apiGet<{ fxRates?: FxItem[] }>("/api/settings"),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}

const FX_SYMBOLS: Record<string, string> = { USD: "$", EUR: "€" };

/**
 * Montant principal en GNF + équivalent converti en secondaire pour chaque
 * devise disposant d'un taux (USD, EUR). La conversion n'apparaît QUE si un
 * taux existe — sinon, rendu strictement identique à <Money>.
 */
export function MoneyFx({
  amount,
  currency = "GNF",
  className,
  tone,
  short,
}: {
  amount: number | null | undefined;
  currency?: string;
  className?: string;
  tone?: "in" | "out";
  short?: boolean;
}) {
  const { data } = useFxRates();
  const conversions = React.useMemo(() => {
    if (amount == null || !isFinite(amount) || amount === 0) return [];
    const rates = data?.fxRates ?? [];
    const out: { code: string; text: string }[] = [];
    for (const code of ["USD", "EUR"]) {
      const fx = rates.find((r) => r.code === code);
      if (!fx || !fx.rate || fx.rate <= 0) continue;
      const value = amount / fx.rate;
      const formatted = new Intl.NumberFormat("fr-FR", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }).format(Math.abs(value));
      out.push({
        code,
        text: `${value < 0 ? "−" : ""}${FX_SYMBOLS[code] ?? ""}${formatted}`,
      });
    }
    return out;
  }, [amount, data?.fxRates]);

  return (
    <span className={cn("inline-flex flex-col items-start leading-tight", className)}>
      <Money
        value={amount}
        currency={currency}
        short={short}
        className={tone === "in" ? "money-in" : tone === "out" ? "money-out" : undefined}
      />
      {conversions.length > 0 && (
        <span className="text-[11px] leading-tight text-muted-foreground tnum whitespace-nowrap">
          {conversions.map((c, i) => (
            <React.Fragment key={c.code}>
              {i > 0 && <span className="mx-1 opacity-50">·</span>}
              ≈ {c.text}
            </React.Fragment>
          ))}
        </span>
      )}
    </span>
  );
}

/* ——— Badge de statut ——— */
export function StatusBadge({
  label,
  tone = "neutral",
  className,
}: {
  label: string;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-sm border px-2 py-0.5 text-[11px] font-medium leading-4",
        badgeTone[tone],
        className
      )}
    >
      {label}
    </span>
  );
}

/* ——— Carte KPI ——— */
export function KpiCard({
  label,
  value,
  hint,
  tone,
  loading,
  children,
  className,
}: {
  label: string;
  value?: React.ReactNode;
  hint?: React.ReactNode;
  tone?: "default" | "in" | "out" | "accent";
  loading?: boolean;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-[10px] border bg-card p-4 shadow-[0_1px_2px_rgba(20,15,5,0.03)]",
        className
      )}
    >
      <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
        {label}
      </p>
      {loading ? (
        <Skeleton className="mt-3 h-9 w-3/4 lux-skeleton" />
      ) : (
        <p
          className={cn(
            "mt-1.5 font-display text-[32px] leading-[1.1] font-medium tnum",
            tone === "in" && "money-in",
            tone === "out" && "money-out",
            tone === "accent" && "text-primary"
          )}
        >
          {value}
        </p>
      )}
      {hint && <p className="mt-1 text-[12px] text-muted-foreground">{hint}</p>}
      {children}
    </div>
  );
}

/* ——— Carte de section ——— */
export function SectionCard({
  title,
  subtitle,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("rounded-[14px] border bg-card", className)}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-4 border-b px-5 py-3.5">
          <div>
            {typeof title === "string" ? (
              <h2 className="font-display text-[20px] leading-tight font-medium">{title}</h2>
            ) : (
              title
            )}
            {subtitle && (
              <p className="mt-0.5 text-[13px] text-muted-foreground">{subtitle}</p>
            )}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn("p-5", bodyClassName)}>{children}</div>
    </section>
  );
}

/* ——— En-tête de page ——— */
export function PageHeader({
  title,
  subtitle,
  actions,
  breadcrumb,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  breadcrumb?: { label: string; onClick?: () => void }[];
}) {
  return (
    <header className="mb-6">
      {breadcrumb && breadcrumb.length > 0 && (
        <nav aria-label="Fil d'Ariane" className="mb-2 flex items-center gap-1 text-[12px] text-muted-foreground">
          {breadcrumb.map((b, i) => (
            <React.Fragment key={i}>
              {i > 0 && <ChevronRight className="size-3 opacity-50" />}
              {b.onClick ? (
                <button
                  onClick={b.onClick}
                  className="transition-colors hover:text-foreground"
                >
                  {b.label}
                </button>
              ) : (
                <span className="text-foreground">{b.label}</span>
              )}
            </React.Fragment>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[32px] leading-[1.15] font-medium">{title}</h1>
          {subtitle && <p className="mt-1 text-[14px] text-muted-foreground">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

/* ——— État vide ——— */
export function EmptyState({
  icon: Icon,
  title,
  hint,
  action,
  className,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  hint?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-14 text-center", className)}>
      {Icon && (
        <div className="mb-3 flex size-11 items-center justify-center rounded-full border bg-secondary/60">
          <Icon className="size-5 text-muted-foreground" />
        </div>
      )}
      <p className="font-display text-[19px] font-medium">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ——— Barre de progression fine ——— */
export function ProgressLux({
  value,
  tone = "accent",
  className,
}: {
  value: number; // 0..1
  tone?: "accent" | "success" | "warning" | "danger";
  className?: string;
}) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  const colors: Record<string, string> = {
    accent: "bg-primary",
    success: "bg-success",
    warning: "bg-warning",
    danger: "bg-destructive",
  };
  return (
    <span className={cn("block h-1 w-full overflow-hidden rounded-full bg-secondary", className)}>
      <span
        className={cn("block h-full rounded-full transition-all duration-500", colors[tone])}
        style={{ width: `${pct}%` }}
      />
    </span>
  );
}

/* ——— Champs de formulaire ——— */
export function Field({
  label,
  required,
  optional,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  required?: boolean;
  optional?: boolean;
  hint?: string;
  error?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label className="flex items-baseline justify-between text-[13px] font-medium">
        <span>
          {label}
          {required && <span className="ml-1 text-destructive">*</span>}
          {optional && (
            <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">facultatif</span>
          )}
        </span>
      </label>
      {children}
      {hint && !error && <p className="text-[12px] text-muted-foreground">{hint}</p>}
      {error && <p className="text-[12px] text-destructive">{error}</p>}
    </div>
  );
}

export const inputCls =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-[13.5px] shadow-none transition-colors placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/15 disabled:opacity-50";

/* ——— Squelettes de page ——— */
export function SkeletonCards({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rounded-[10px] border bg-card p-4">
          <Skeleton className="h-3 w-24 lux-skeleton" />
          <Skeleton className="mt-3 h-9 w-3/4 lux-skeleton" />
          <Skeleton className="mt-2 h-3 w-1/2 lux-skeleton" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonRows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-2.5">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-11 w-full rounded-md lux-skeleton" style={{ opacity: 1 - i * 0.09 }} />
      ))}
    </div>
  );
}

/* ——— Jauge d'occupation ——— */
export function Gauge({
  value,
  label,
  sub,
}: {
  value: number; // 0..1
  label?: string;
  sub?: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <svg viewBox="0 0 44 44" className="size-12 -rotate-90">
        <circle cx="22" cy="22" r="18" fill="none" strokeWidth="4" className="stroke-secondary" />
        <circle
          cx="22" cy="22" r="18" fill="none" strokeWidth="4" strokeLinecap="round"
          className="stroke-primary transition-all duration-700"
          strokeDasharray={`${Math.max(0, Math.min(1, value)) * 113} 113`}
        />
      </svg>
      <div>
        <p className="font-display text-[24px] leading-none font-medium tnum">{fmtPct(value, 0)}</p>
        {label && <p className="mt-0.5 text-[12px] text-muted-foreground">{label}</p>}
        {sub && <p className="text-[12px] text-muted-foreground">{sub}</p>}
      </div>
    </div>
  );
}

/* ——— Habilitation d'écriture : false pour un compte propriétaire cloisonné ——— */
export function useCanWrite(): boolean {
  const { data } = useQuery({
    queryKey: ["session"],
    queryFn: () => apiGet<{ user: { isStaff?: boolean } | null }>("/api/auth/session"),
    staleTime: 30_000,
    retry: false,
  });
  // Défaut true pendant le chargement : le personnel ne voit jamais ses
  // boutons clignoter ; un compte OWNER les voit disparaître à l'arrivée.
  return data?.user?.isStaff !== false;
}
