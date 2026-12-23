"use client";

// ————— Shell applicatif : barre latérale, barre supérieure, routage par état —————
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client";
import { useApp, PERIOD_OPTIONS, type ViewKey, type PeriodMonths } from "@/lib/store";
import { fmtDateLong } from "@/lib/format";
import { CommandPalette } from "./command-palette";
import { NotificationsBell } from "./notifications";
import { Login } from "./login";
import { ActivationScreen } from "./activation-screen";
import { DashboardView } from "./views/dashboard";
import { PropertiesView } from "./views/properties";
import { TenantsView } from "./views/tenants";
import { LeasesView } from "./views/leases";
import { RentsView } from "./views/rents";
import { InvoicesView } from "./views/invoices";
import { SalesView } from "./views/sales";
import { ChargesView } from "./views/charges";
import { IncidentsView } from "./views/incidents";
import { FinancesView } from "./views/finances";
import { DocumentsView } from "./views/documents";
import { ReportsView } from "./views/reports";
import { AiView } from "./views/ai";
import { VoiceView } from "./views/voice";
import { SettingsView } from "./views/settings";
import { HostingView } from "./views/hosting";
import type { Agency, SessionUser } from "@/lib/types";
import {
  LayoutDashboard, Building2, Users, FileSignature, Banknote, FileText, Tag,
  Receipt, Landmark, FolderOpen, BarChart3, Sparkles, Settings, Search, Plus,
  Moon, Sun, PanelLeftClose, PanelLeftOpen, LogOut, ChevronDown, Loader2, Lock, Wrench, Mic,
} from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { USER_ROLES } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";

const NAV: { view: ViewKey; label: string; icon: React.ComponentType<{ className?: string }>; staffOnly?: boolean; superAdminOnly?: boolean }[] = [
  { view: "dashboard", label: "Tableau de bord", icon: LayoutDashboard },
  { view: "properties", label: "Biens", icon: Building2 },
  { view: "tenants", label: "Locataires", icon: Users },
  { view: "leases", label: "Baux", icon: FileSignature },
  { view: "rents", label: "Loyers & encaissements", icon: Banknote },
  { view: "invoices", label: "Factures", icon: FileText },
  { view: "sales", label: "Ventes", icon: Tag },
  { view: "charges", label: "Charges & dépenses", icon: Receipt },
  { view: "incidents", label: "Interventions", icon: Wrench },
  { view: "finances", label: "Finances", icon: Landmark, staffOnly: true },
  { view: "documents", label: "Documents", icon: FolderOpen },
  { view: "reports", label: "Rapports", icon: BarChart3 },
  { view: "ai", label: "Assistant IA", icon: Sparkles },
  { view: "voice", label: "Voix", icon: Mic },
  { view: "settings", label: "Paramètres", icon: Settings },
  { view: "saas", label: "Hébergement", icon: Building2, superAdminOnly: true },
];

export function AppShell() {
  const { view, setView, sidebarCollapsed, toggleSidebar, openPalette, openCreate } = useApp();
  const period = useApp((s) => s.period);
  const setPeriod = useApp((s) => s.setPeriod);
  const queryClient = useQueryClient();
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  const isMobile = useIsMobile();

  // Sur mobile, la barre latérale se replie automatiquement en icônes
  React.useEffect(() => {
    if (isMobile && !useApp.getState().sidebarCollapsed) {
      useApp.setState({ sidebarCollapsed: true });
    }
  }, [isMobile]);

  const { data: userData, isLoading: sessionLoading } = useQuery({
    queryKey: ["session"],
    queryFn: () => apiGet<{ user: SessionUser | null }>("/api/auth/session"),
    staleTime: 30_000,
  });
  const session = userData?.user ?? null;

  // État de licence (édition Bureau) — l'écran d'activation remplace tout
  // lorsque la licence manque, est révoquée ou hors tolérance hors-ligne.
  const { data: license } = useQuery({
    queryKey: ["license-status"],
    queryFn: () =>
      apiGet<{
        enabled: boolean;
        state: "disabled" | "ok" | "grace" | "locked";
        daysLeft?: number;
        error?: string;
      }>("/api/app/license"),
    staleTime: 60_000,
    retry: 1,
  });
  const licenseLocked = license?.enabled && license.state === "locked";

  const { data: bootstrap } = useQuery({
    queryKey: ["bootstrap"],
    queryFn: () => apiGet<{ agency: Agency }>("/api/bootstrap"),
    enabled: !!session,
  });

  // Miroir offline : relance du planificateur au chargement de l'app
  // (session déjà valide après un rechargement — sans passer par le login).
  React.useEffect(() => {
    if (!session) return;
    let cancelled = false;
    void import("@/lib/offline/sync").then((m) => {
      if (cancelled) return;
      void m.syncNow();
      m.startSyncScheduler();
    });
    return () => { cancelled = true; };
  }, [session]);

  if (licenseLocked) {
    return (
      <ActivationScreen
        error={license?.error}
        onActivated={() => queryClient.invalidateQueries({ queryKey: ["license-status"] })}
      />
    );
  }

  if (sessionLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!session) {
    return (
      <>
        {license?.enabled && license.state === "grace" && (
          <div className="border-b border-warning/30 bg-warning/10 px-4 py-2 text-center text-[12.5px] text-foreground">
            <Lock className="mr-1.5 inline size-3.5 text-warning" />
            Licence : validation en attente — {license.daysLeft} jour{license.daysLeft! > 1 ? "s" : ""} de tolérance
            hors-ligne avant blocage. Reconnectez-vous à Internet.
          </div>
        )}
        <Login
          onLoggedIn={() => queryClient.invalidateQueries({ queryKey: ["session"] })}
        />
      </>
    );
  }

  const agency = bootstrap?.agency;
  const collapsed = sidebarCollapsed;

  // Compte propriétaire cloisonné (isStaff = false) : navigation seule, pas d'écritures
  const canWrite = session.isStaff !== false;

  const newMenu: { label: string; kind: Parameters<typeof openCreate>[0]; view: ViewKey }[] = [
    { label: "Un bien", kind: "property", view: "properties" },
    { label: "Un locataire", kind: "tenant", view: "tenants" },
    { label: "Un propriétaire", kind: "owner", view: "properties" },
    { label: "Un bail", kind: "lease", view: "leases" },
    { label: "Un encaissement", kind: "payment", view: "rents" },
    { label: "Une charge", kind: "charge", view: "charges" },
    { label: "Un mouvement financier", kind: "tx", view: "finances" },
  ];
  const writableMenu = canWrite ? newMenu : [];

  // Verrouillage de période (bandeau d'avertissement tant que la date est future)
  const lockedUntilDate = agency?.lockedUntil ? new Date(agency.lockedUntil) : null;
  const periodLocked =
    lockedUntilDate != null && !isNaN(lockedUntilDate.getTime()) && lockedUntilDate.getTime() > Date.now();

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      {/* ————— Barre latérale ————— */}
      <nav
        aria-label="Navigation principale"
        className={cn(
          "flex shrink-0 flex-col border-r bg-sidebar transition-[width] duration-200",
          collapsed ? "w-[72px]" : "w-[264px]"
        )}
      >
        {/* Logo / agence */}
        <div className={cn("flex items-center gap-3 border-b px-4 py-4", collapsed && "justify-center px-2")}>
          <div className="flex size-9 shrink-0 items-center justify-center rounded-[8px] bg-primary font-display text-[16px] font-semibold text-primary-foreground">
            {agency?.monogram ?? "D"}
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate font-display text-[16px] font-medium leading-tight">
                {agency?.name ?? "Agence"}
              </p>
              <p className="text-[11px] text-muted-foreground">Espace de gestion</p>
            </div>
          )}
        </div>

        {/* Menu */}
        <div className="flex-1 overflow-y-auto px-2.5 py-3">
          <ul className="space-y-0.5">
            {NAV.filter((item) => (session.isStaff !== false || !item.staffOnly) && (session.role === "SUPERADMIN" || !item.superAdminOnly)).map((item) => {
              const active = view === item.view || (view === "properties" && item.view === "properties");
              return (
                <li key={item.view}>
                  <button
                    onClick={() => setView(item.view)}
                    title={collapsed ? item.label : undefined}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "group relative flex w-full items-center gap-3 rounded-md px-3 py-2 text-[13.5px] transition-colors",
                      collapsed && "justify-center px-0",
                      active
                        ? "bg-secondary font-medium text-foreground"
                        : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                    )}
                  >
                    {active && (
                      <span className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-primary" />
                    )}
                    <item.icon className={cn("size-[17px] shrink-0", active && "text-primary")} />
                    {!collapsed && item.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Pied : utilisateur + réducteur */}
        <div className="border-t px-2.5 py-3">
          <div className={cn("flex items-center gap-2.5 rounded-md px-2 py-1.5", collapsed && "justify-center px-0")}>
            <div className="flex size-8 shrink-0 items-center justify-center rounded-full border bg-secondary text-[12px] font-medium">
              {session.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}
            </div>
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium leading-tight">{session.name}</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {USER_ROLES[session.role] ?? session.role}
                </p>
              </div>
            )}
            {!collapsed && (
              <button
                onClick={async () => {
                  await apiPost("/api/auth/logout");
                  // Purge de TOUT le cache puis rechargement complet :
                  // retour garanti à l'écran de connexion, aucune donnée
                  // résiduelle en mémoire (postes partagés).
                  queryClient.clear();
                  window.location.assign(window.location.origin + "/");
                }}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive"
                aria-label="Se déconnecter"
                title="Se déconnecter"
              >
                <LogOut className="size-3.5" />
              </button>
            )}
          </div>
          <button
            onClick={toggleSidebar}
            className={cn(
              "mt-1 flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-[12.5px] text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground",
              collapsed && "justify-center px-0"
            )}
          >
            {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
            {!collapsed && "Réduire le menu"}
          </button>
        </div>
      </nav>

      {/* ————— Colonne principale ————— */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Barre supérieure */}
        <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-background px-4 md:px-6">
          <button
            onClick={() => openPalette(true)}
            className="flex h-8 w-full max-w-[340px] items-center gap-2.5 rounded-md border bg-card px-3 text-[13px] text-muted-foreground transition-colors hover:border-primary/40"
          >
            <Search className="size-3.5" />
            <span className="flex-1 text-left">Rechercher…</span>
            <kbd className="hidden rounded border bg-secondary px-1.5 py-0.5 text-[10px] font-medium sm:inline">Ctrl K</kbd>
          </button>

          <div className="ml-auto flex items-center gap-2">
            {/* Sélecteur de période globale (3 / 6 / 12 / 24 mois) */}
            <div
              className="hidden items-center gap-0.5 rounded-md border p-0.5 md:flex"
              role="group"
              aria-label="Période d'analyse globale"
            >
              {PERIOD_OPTIONS.map((p) => (
                <button
                  key={p}
                  onClick={() => setPeriod(p as PeriodMonths)}
                  aria-pressed={period === p}
                  className={cn(
                    "rounded-sm px-2 py-1 text-[11.5px] tnum transition-colors",
                    period === p
                      ? "bg-secondary font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {p} m
                </button>
              ))}
            </div>

            {writableMenu.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className="flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-[13px] font-medium text-primary-foreground transition-opacity hover:opacity-90">
                    <Plus className="size-3.5" />
                    <span className="hidden sm:inline">Nouveau</span>
                    <ChevronDown className="size-3 opacity-70" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {writableMenu.map((m) => (
                    <DropdownMenuItem
                      key={m.kind}
                      onClick={() => {
                        if (view !== m.view) setView(m.view);
                        openCreate(m.kind);
                      }}
                    >
                      {m.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            <NotificationsBell />

            {mounted && (
              <button
                onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
                className="flex size-8 items-center justify-center rounded-md border text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                aria-label="Basculer clair / sombre"
              >
                {resolvedTheme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </button>
            )}
          </div>
        </header>

        {/* Bandeau de verrouillage de période */}
        {periodLocked && lockedUntilDate && (
          <div
            role="status"
            className="flex shrink-0 items-center gap-2 border-b bg-warning/10 px-4 py-2 text-[12.5px] text-warning md:px-6"
          >
            <Lock className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              Période verrouillée jusqu'au {fmtDateLong(lockedUntilDate)} — écritures rétroactives
              bloquées
            </span>
          </div>
        )}

        {/* Contenu */}
        <main className="flex-1 overflow-y-auto">
          <div className="mx-auto flex min-h-full w-full max-w-[1440px] flex-col px-4 py-6 md:px-8">
            <div className="flex-1 lux-fade" key={view}>
              {view === "dashboard" && <DashboardView />}
              {view === "properties" && <PropertiesView />}
              {view === "tenants" && <TenantsView />}
              {view === "leases" && <LeasesView />}
              {view === "rents" && <RentsView />}
              {view === "invoices" && <InvoicesView />}
              {view === "sales" && <SalesView />}
              {view === "charges" && <ChargesView />}
              {view === "incidents" && <IncidentsView />}
              {view === "finances" && <FinancesView />}
              {view === "documents" && <DocumentsView />}
              {view === "reports" && <ReportsView />}
              {view === "ai" && <AiView />}
              {view === "voice" && <VoiceView />}
              {view === "settings" && <SettingsView />}
            {view === "saas" && <HostingView />}
            </div>
            <footer className="mt-auto pt-10">
              <div className="flex flex-wrap items-center justify-between gap-2 border-t px-1 pb-2 pt-3 text-[11.5px] text-muted-foreground">
                <span>
                  Orbis · Gestion immobilière — {agency?.name ?? ""}
                </span>
                <span>Données de démonstration · GNF</span>
              </div>
            </footer>
          </div>
        </main>
      </div>

      <CommandPalette />
    </div>
  );
}
