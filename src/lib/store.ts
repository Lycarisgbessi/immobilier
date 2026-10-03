// État de navigation global (SPA)
import { create } from "zustand";

export type ViewKey =
  | "dashboard"
  | "properties"
  | "tenants"
  | "leases"
  | "rents"
  | "invoices"
  | "sales"
  | "charges"
  | "incidents"
  | "finances"
  | "documents"
  | "reports"
  | "ai"
  | "settings";

export type CreateKind =
  | "property"
  | "lease"
  | "payment"
  | "charge"
  | "tenant"
  | "owner"
  | "tx"
  | "cost";

/** Période d'analyse globale (mois) — sélecteur segmenté de la barre supérieure */
export type PeriodMonths = 3 | 6 | 12 | 24;

export const PERIOD_OPTIONS = [3, 6, 12, 24] as const;

interface AppState {
  view: ViewKey;
  propertyId: string | null;
  tenantId: string | null;
  saleId: string | null;
  leaseId: string | null;
  ownerId: string | null; // focus propriétaire (palette → biens)
  dueId: string | null; // focus échéance (palette → loyers)
  period: PeriodMonths; // période d'analyse globale (défaut 12 mois)
  paletteOpen: boolean;
  sidebarCollapsed: boolean;
  createKind: CreateKind | null;
  aiSeed: string | null; // question pré-remplie pour l'assistant IA
  setView: (
    v: ViewKey,
    opts?: {
      propertyId?: string | null;
      tenantId?: string | null;
      saleId?: string | null;
      leaseId?: string | null;
      ownerId?: string | null;
      dueId?: string | null;
    }
  ) => void;
  setPeriod: (p: PeriodMonths) => void;
  openPalette: (open: boolean) => void;
  toggleSidebar: () => void;
  openCreate: (kind: CreateKind | null) => void;
  askAi: (question: string) => void;
}

export const useApp = create<AppState>((set) => ({
  view: "dashboard",
  propertyId: null,
  tenantId: null,
  saleId: null,
  leaseId: null,
  ownerId: null,
  dueId: null,
  period: 12,
  paletteOpen: false,
  sidebarCollapsed: false,
  createKind: null,
  aiSeed: null,
  setView: (view, opts) =>
    set({
      view,
      propertyId: opts?.propertyId ?? null,
      tenantId: opts?.tenantId ?? null,
      saleId: opts?.saleId ?? null,
      leaseId: opts?.leaseId ?? null,
      ownerId: opts?.ownerId ?? null,
      dueId: opts?.dueId ?? null,
    }),
  setPeriod: (period) => set({ period }),
  openPalette: (paletteOpen) => set({ paletteOpen }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  openCreate: (createKind) => set({ createKind }),
  askAi: (aiSeed) => set({ view: "ai", aiSeed }),
}));
