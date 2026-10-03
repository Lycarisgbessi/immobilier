"use client";

// ————— Cloche de notifications (alertes) —————
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { apiGet } from "@/lib/client";
import { useApp } from "@/lib/store";
import { fmtDate } from "@/lib/format";
import type { AlertItem } from "@/lib/types";
import { Bell, AlertTriangle, FileWarning, CalendarClock, Receipt, Banknote } from "lucide-react";
import { cn } from "@/lib/utils";

const KIND_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  DOC_EXPIRY: FileWarning,
  LEASE_END: CalendarClock,
  CHARGE_TO_PAY: Receipt,
  LATE_RENT: Banknote,
};

export function NotificationsBell() {
  const [open, setOpen] = React.useState(false);
  const setView = useApp((s) => s.setView);
  const { data } = useQuery({
    queryKey: ["alerts"],
    queryFn: () => apiGet<{ alerts: AlertItem[]; count: number }>("/api/alerts"),
    refetchInterval: 60_000,
  });
  const count = data?.count ?? 0;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className="relative flex size-8 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          aria-label={`Notifications (${count})`}
        >
          <Bell className="size-4" />
          {count > 0 && (
            <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-semibold text-white">
              {count > 99 ? "99+" : count}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[340px] p-0">
        <div className="border-b px-4 py-2.5">
          <p className="text-[13px] font-medium">Alertes et rappels</p>
        </div>
        <div className="max-h-[360px] overflow-y-auto">
          {!data && (
            <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">Chargement…</p>
          )}
          {data && count === 0 && (
            <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
              Aucune alerte — tout est en ordre.
            </p>
          )}
          {data?.alerts.map((a) => {
            const Icon = KIND_ICON[a.kind] ?? AlertTriangle;
            return (
              <button
                key={a.id}
                onClick={() => {
                  if (a.link) {
                    setView(a.link.view as never, {
                      propertyId: a.link.id ?? undefined,
                    });
                  }
                  setOpen(false);
                }}
                className="flex w-full items-start gap-3 border-b px-4 py-3 text-left transition-colors last:border-0 hover:bg-secondary/60"
              >
                <Icon
                  className={cn(
                    "mt-0.5 size-4 shrink-0",
                    a.severity === "danger" ? "text-destructive" : "text-warning"
                  )}
                />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium">{a.title}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">{a.detail}</span>
                  {a.date && (
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {fmtDate(a.date)}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
