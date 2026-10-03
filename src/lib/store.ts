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

interface AppState {
  view: ViewKey;
  propertyId: string | null;
  tenantId: string | null;
  saleId: string | null;
  paletteOpen: boolean;
  sidebarCollapsed: boolean;
  createKind: CreateKind | null;
  aiSeed: string | null; // question pré-remplie pour l'assistant IA
  setView: (v: ViewKey, opts?: { propertyId?: string | null; tenantId?: string | null; saleId?: string | null }) => void;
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
    }),
  openPalette: (paletteOpen) => set({ paletteOpen }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  openCreate: (createKind) => set({ createKind }),
  askAi: (aiSeed) => set({ view: "ai", aiSeed }),
}));
