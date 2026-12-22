"use client";

// ————— Palette de commandes (Ctrl/Cmd + K) —————
import * as React from "react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { apiGet } from "@/lib/client";
import { useQuery } from "@tanstack/react-query";
import { useApp, type ViewKey } from "@/lib/store";
import type { SearchHit } from "@/app/api/search/route";
import {
  LayoutDashboard, Building2, Users, FileSignature, Banknote, FileText, Tag,
  Receipt, Landmark, FolderOpen, BarChart3, Sparkles, Settings, Plus, Search, Wrench,
} from "lucide-react";

const NAV: { view: ViewKey; label: string; icon: React.ComponentType<{ className?: string }>; staffOnly?: boolean }[] = [
  { view: "dashboard", label: "Aller au tableau de bord", icon: LayoutDashboard },
  { view: "properties", label: "Aller aux biens", icon: Building2 },
  { view: "tenants", label: "Aller aux locataires", icon: Users },
  { view: "leases", label: "Aller aux baux", icon: FileSignature },
  { view: "rents", label: "Aller aux loyers & encaissements", icon: Banknote },
  { view: "invoices", label: "Aller aux factures", icon: FileText },
  { view: "sales", label: "Aller aux ventes", icon: Tag },
  { view: "charges", label: "Aller aux charges & dépenses", icon: Receipt },
  { view: "incidents", label: "Aller aux interventions", icon: Wrench },
  { view: "finances", label: "Aller aux finances", icon: Landmark, staffOnly: true },
  { view: "documents", label: "Aller aux documents", icon: FolderOpen },
  { view: "reports", label: "Aller aux rapports", icon: BarChart3 },
  { view: "ai", label: "Aller à l'assistant IA", icon: Sparkles },
  { view: "settings", label: "Aller aux paramètres", icon: Settings },
];

const HIT_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  property: Building2,
  tenant: Users,
  invoice: FileText,
  lease: FileSignature,
  due: Banknote,
  owner: Users,
  doc: FolderOpen,
  sale: Tag,
};

export function CommandPalette() {
  const { paletteOpen, openPalette, setView, openCreate } = useApp();
  const [query, setQuery] = React.useState("");
  const [hits, setHits] = React.useState<SearchHit[]>([]);
  const [loading, setLoading] = React.useState(false);
  // Cloisonnement : la navigation « Finances » est réservée au personnel
  const { data: sessionData } = useQuery({
    queryKey: ["session"],
    queryFn: () => apiGet<{ user: { isStaff?: boolean } | null }>("/api/auth/session"),
    staleTime: 30_000,
  });
  const isStaff = sessionData?.user?.isStaff !== false;

  React.useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        openPalette(!paletteOpen);
      }
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, [paletteOpen, openPalette]);

  React.useEffect(() => {
    if (!paletteOpen) return;
    setQuery("");
  }, [paletteOpen]);

  React.useEffect(() => {
    if (query.trim().length < 2) {
      setHits([]);
      return;
    }
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const data = await apiGet<{ hits: SearchHit[] }>(`/api/search?q=${encodeURIComponent(query)}`);
        setHits(data.hits);
      } catch {
        setHits([]);
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => clearTimeout(t);
  }, [query]);

  const close = () => openPalette(false);

  return (
    <CommandDialog open={paletteOpen} onOpenChange={openPalette}>
      <CommandInput
        placeholder="Rechercher un bien, un locataire, une facture…"
        value={query}
        onValueChange={setQuery}
      />
      <CommandList className="min-h-[280px]">
        {loading && query.length >= 2 && (
          <p className="px-4 py-3 text-[13px] text-muted-foreground">Recherche…</p>
        )}
        {!loading && query.length >= 2 && hits.length === 0 && (
          <CommandEmpty>Aucun résultat.</CommandEmpty>
        )}
        {hits.length > 0 && (
          <CommandGroup heading="Résultats">
            {hits.map((h) => {
              const Icon = HIT_ICON[h.kind] ?? Search;
              return (
                <CommandItem
                  key={`${h.kind}-${h.id}`}
                  value={`${h.title} ${h.subtitle ?? ""}`}
                  onSelect={() => {
                    // Navigation selon le type de résultat (slots dédiés par vue)
                    switch (h.kind) {
                      case "property":
                        setView("properties", { propertyId: h.id });
                        break;
                      case "tenant":
                        setView("tenants", { tenantId: h.id });
                        break;
                      case "lease":
                        setView("leases", { leaseId: h.id });
                        break;
                      case "due":
                        setView("rents", { dueId: h.id });
                        break;
                      case "owner":
                        setView("properties", { ownerId: h.id });
                        break;
                      case "sale":
                        setView("sales", { saleId: h.id });
                        break;
                      case "doc":
                        setView("documents");
                        break;
                      case "invoice":
                      default:
                        setView(h.view as ViewKey);
                        break;
                    }
                    close();
                  }}
                >
                  <Icon className="mr-2 size-4 text-muted-foreground" />
                  <span>{h.title}</span>
                  {h.subtitle && (
                    <span className="ml-2 text-[12px] text-muted-foreground">{h.subtitle}</span>
                  )}
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}
        <CommandSeparator />
        {isStaff && (
        <CommandGroup heading="Créer">
          <CommandItem
            value="créer un bien"
            onSelect={() => {
              setView("properties");
              openCreate("property");
              close();
            }}
          >
            <Plus className="mr-2 size-4 text-muted-foreground" />
            Créer un bien
          </CommandItem>
          <CommandItem
            value="créer un locataire"
            onSelect={() => {
              setView("tenants");
              openCreate("tenant");
              close();
            }}
          >
            <Plus className="mr-2 size-4 text-muted-foreground" />
            Créer un locataire
          </CommandItem>
        </CommandGroup>
        )}
        <CommandSeparator />
        <CommandGroup heading="Navigation">
          {NAV.filter((n) => isStaff || !n.staffOnly).map((n) => (
            <CommandItem
              key={n.view}
              value={n.label}
              onSelect={() => {
                setView(n.view);
                close();
              }}
            >
              <n.icon className="mr-2 size-4 text-muted-foreground" />
              {n.label}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
