"use client";

// ————— Cloche de notifications (alertes) — accusé de lecture client —————
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { apiGet } from "@/lib/client";
import { useApp } from "@/lib/store";
import { fmtDate } from "@/lib/format";
import type { AlertItem } from "@/lib/types";
import { Bell, AlertTriangle, FileWarning, CalendarClock, Receipt, Banknote, CheckCheck } from "lucide-react";
import { cn } from "@/lib/utils";

const KIND_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  DOC_EXPIRY: FileWarning,
  LEASE_END: CalendarClock,
  CHARGE_TO_PAY: Receipt,
  LATE_RENT: Banknote,
};

/** Stockage local des accusés de lecture : id d'alerte → date de lecture (ISO) */
const READ_KEY = "dm_alerts_read";
const READ_TTL_MS = 7 * 24 * 60 * 60 * 1000; // purgé au-delà de 7 jours

function loadReadMap(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(READ_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    const cutoff = Date.now() - READ_TTL_MS;
    const out: Record<string, string> = {};
    for (const [id, at] of Object.entries(parsed)) {
      const t = new Date(at).getTime();
      if (Number.isFinite(t) && t >= cutoff) out[id] = at;
    }
    return out;
  } catch {
    return {};
  }
}

function persistReadMap(map: Record<string, string>) {
  try {
    window.localStorage.setItem(READ_KEY, JSON.stringify(map));
  } catch {
    /* quota indisponible — l'accusé de lecture est purement cosmétique */
  }
}

export function NotificationsBell() {
  const [open, setOpen] = React.useState(false);
  const [readMap, setReadMap] = React.useState<Record<string, string>>({});
  const setView = useApp((s) => s.setView);
  const { data } = useQuery({
    queryKey: ["alerts"],
    queryFn: () => apiGet<{ alerts: AlertItem[]; count: number }>("/api/alerts"),
    refetchInterval: 60_000,
  });

  // Chargement + purge des accusés expirés (> 7 jours) — client uniquement
  React.useEffect(() => {
    const map = loadReadMap();
    setReadMap(map);
    persistReadMap(map);
  }, [open]);

  const alerts = data?.alerts ?? [];
  const unreadCount = alerts.filter((a) => !readMap[a.id]).length;

  const markRead = (id: string) => {
    setReadMap((prev) => {
      if (prev[id]) return prev;
      const next = { ...prev, [id]: new Date().toISOString() };
      persistReadMap(next);
      return next;
    });
  };

  const markAllRead = () => {
    setReadMap((prev) => {
      const now = new Date().toISOString();
      const next = { ...prev };
      for (const a of alerts) next[a.id] = next[a.id] ?? now;
      persistReadMap(next);
      return next;
    });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className="relative flex size-8 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          aria-label={`Notifications (${unreadCount} non lue${unreadCount > 1 ? "s" : ""})`}
        >
          <Bell className="size-4" />
          {unreadCount > 0 && (
            <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-semibold text-white">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[340px] p-0">
        <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
          <p className="text-[13px] font-medium">Alertes et rappels</p>
          {unreadCount > 0 && (
            <button
              onClick={markAllRead}
              className="flex items-center gap-1 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
            >
              <CheckCheck className="size-3.5" aria-hidden="true" />
              Tout marquer comme lu
            </button>
          )}
        </div>
        <div className="max-h-[360px] overflow-y-auto">
          {!data && (
            <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">Chargement…</p>
          )}
          {data && alerts.length === 0 && (
            <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
              Aucune alerte — tout est en ordre.
            </p>
          )}
          {data && alerts.length > 0 && unreadCount === 0 && (
            <p className="border-b bg-secondary/40 px-4 py-1.5 text-center text-[11.5px] text-muted-foreground">
              Tout a été lu
            </p>
          )}
          {alerts.map((a) => {
            const Icon = KIND_ICON[a.kind] ?? AlertTriangle;
            const isUnread = !readMap[a.id];
            return (
              <button
                key={a.id}
                onClick={() => {
                  markRead(a.id);
                  if (a.link) {
                    setView(a.link.view as never, {
                      propertyId: a.link.id ?? undefined,
                    });
                  }
                  setOpen(false);
                }}
                className="flex w-full items-start gap-3 border-b px-4 py-3 text-left transition-colors last:border-0 hover:bg-secondary/60"
                title={isUnread ? "Marquer comme lue et ouvrir" : undefined}
              >
                <Icon
                  className={cn(
                    "mt-0.5 size-4 shrink-0",
                    a.severity === "danger" ? "text-destructive" : "text-warning"
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium">{a.title}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">{a.detail}</span>
                  {a.date && (
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {fmtDate(a.date)}
                    </span>
                  )}
                </span>
                {isUnread && (
                  <span
                    className="mt-1.5 inline-block size-1.5 shrink-0 rounded-full bg-primary"
                    aria-label="Non lue"
                  />
                )}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
