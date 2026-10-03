// Types partagés client/serveur — contrats d'API

export interface Agency {
  id: string;
  name: string;
  monogram: string;
  accentColor: string;
  currency: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  legalMentions?: string | null;
  invoicePrefix: string;
  receiptPrefix: string;
  /** Verrouillage de période : aucune écriture financière antérieure à cette date (ISO) */
  lockedUntil?: string | null;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: string;
  /** Compte propriétaire cloisonné : entité Owner reliée (non null → périmètre restreint) */
  ownerId?: string | null;
  /** Habilitations d'administration (SUPERADMIN/ADMIN) */
  isAdmin?: boolean;
  /** Personnel de l'agence (tout sauf OWNER) — accès aux vues opérationnelles */
  isStaff?: boolean;
}

export interface Owner {
  id: string;
  name: string;
  type: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  notes?: string | null;
  propertyCount?: number;
}

export interface PropertyMetrics {
  costsTotal: number;
  chargesTotal: number;
  charges12m: number;
  rentsTotal: number;
  rents12m: number;
  netResult12m: number;
  grossYield: number | null;
  netYield: number | null;
  amortMonths: number | null;
  amortProgress: number;
  occupancyRate: number | null;
  vacancyLossMonthly: number;
  unitCount: number;
  rentedUnits: number;
  dossierCompleteness: number;
  capitalGain: number | null;
  capitalGainPct: number | null;
  holdingMonths: number | null;
  currentValue: number | null;
}

export interface ActiveLeaseInfo {
  leaseId: string;
  tenantName: string;
  rentAmount: number;
  endDate: string;
  dueDay: number;
}

export interface PropertyItem {
  id: string;
  parentId?: string | null;
  name: string;
  reference?: string | null;
  type: string;
  customType?: string | null;
  address?: string | null;
  city?: string | null;
  areaSqm?: number | null;
  rooms?: number | null;
  level?: number | null;
  description?: string | null;
  photoUrl?: string | null;
  purpose: string;
  status: string;
  acquisitionMode?: string | null;
  targetRent?: number | null;
  ownerName?: string | null;
  createdAt: string;
  metrics: PropertyMetrics;
  activeLease?: ActiveLeaseInfo | null;
}

export interface PropertyDetail extends PropertyItem {
  gpsLat?: number | null;
  gpsLng?: number | null;
  owner?: Owner | null;
  children: PropertyItem[];
  docs: DocItem[];
  costs: CostItem[];
  charges: ChargeItem[];
  leases: LeaseItem[];
  payments: PaymentItem[];
  invoices: InvoiceItem[];
  sale: SaleDetail | null;
  txs: TxItem[];
  metricsDetail: {
    gainLines?: { label: string; amount: number; kind: "out" | "in" }[];
  };
}

export interface DocItem {
  id: string;
  propertyId?: string | null;
  propertyName?: string | null;
  name: string;
  category: string;
  fileName?: string | null;
  mimeType?: string | null;
  size?: number | null;
  hasFile?: boolean;
  docDate?: string | null;
  expiryDate?: string | null;
  tags?: string | null;
  comment?: string | null;
  createdAt: string;
}

export interface CostItem {
  id: string;
  propertyId: string;
  propertyName?: string | null;
  category: string;
  label: string;
  amount: number;
  currency: string;
  date: string;
  vendor?: string | null;
  notes?: string | null;
}

export interface ChargeItem {
  id: string;
  propertyId: string;
  propertyName?: string | null;
  category: string;
  label: string;
  amount: number;
  currency: string;
  frequency: string;
  date: string;
  paidBy: string;
  rebillable: boolean;
  status: string;
  supplier?: string | null;
  budget?: number | null;
  notes?: string | null;
}

export interface TenantItem {
  id: string;
  name: string;
  type: string;
  email?: string | null;
  phone?: string | null;
  idNumber?: string | null;
  profession?: string | null;
  employer?: string | null;
  guarantor?: string | null;
  address?: string | null;
  notes?: string | null;
  activeLeases?: number;
  totalPaid?: number;
  lateCount?: number;
  riskScore?: number | null;
}

export interface LeaseItem {
  id: string;
  propertyId: string;
  propertyName: string;
  tenantId: string;
  tenantName: string;
  startDate: string;
  endDate: string;
  renewal: string;
  rentAmount: number;
  chargesAmount: number;
  currency: string;
  frequency: string;
  dueDay: number;
  deposit: number;
  advance: number;
  chargesIncluded: boolean;
  clauses?: string | null;
  status: string;
  notes?: string | null;
  duesCount?: number;
  paidCount?: number;
  lateCount?: number;
}

export interface DueItem {
  id: string;
  leaseId: string;
  propertyId?: string | null;
  propertyName?: string | null;
  tenantId?: string | null;
  tenantName?: string | null;
  dueDate: string;
  amount: number;
  paidAmount: number;
  status: string;
}

export interface PaymentItem {
  id: string;
  leaseId?: string | null;
  dueId?: string | null;
  propertyId?: string | null;
  propertyName?: string | null;
  tenantName?: string | null;
  amount: number;
  currency: string;
  method: string;
  reference?: string | null;
  date: string;
  notes?: string | null;
  invoiceNumber?: string | null;
}

export interface InvoiceLine {
  label: string;
  qty?: number;
  unitPrice?: number;
  amount: number;
}

export interface InvoiceTax {
  name: string;
  rate: number;
  amount: number;
}

export interface InvoiceItem {
  id: string;
  number: string;
  type: string;
  leaseId?: string | null;
  tenantId?: string | null;
  tenantName?: string | null;
  propertyId?: string | null;
  propertyName?: string | null;
  date: string;
  periodLabel?: string | null;
  status: string;
  subtotal: number;
  taxes: InvoiceTax[];
  total: number;
  currency: string;
  clientName?: string | null;
  clientInfo?: string | null;
  notes?: string | null;
  lines: InvoiceLine[];
  paymentId?: string | null;
}

export interface SaleItem {
  id: string;
  propertyId: string;
  propertyName: string;
  buyerName: string;
  buyerPhone?: string | null;
  buyerEmail?: string | null;
  listPrice?: number | null;
  listDate?: string | null;
  salePrice: number;
  saleDate: string;
  fees: number;
  paymentMode: string;
  status: string;
  notes?: string | null;
  capitalGain?: number | null;
  capitalGainPct?: number | null;
}

export interface SaleDetail extends SaleItem {
  gainLines: { label: string; amount: number; kind: "out" | "in" }[];
  costOfOwnership: number;
  chargesTotal: number;
  costsTotal: number;
  rentsCollected: number;
  holdingMonths: number | null;
  globalResult: number | null;
}

export interface TxItem {
  id: string;
  propertyId?: string | null;
  propertyName?: string | null;
  accountId?: string | null;
  accountName?: string | null;
  type: "IN" | "OUT" | string;
  category: string;
  label: string;
  amount: number;
  currency: string;
  date: string;
  refType?: string | null;
  notes?: string | null;
}

export interface AccountItem {
  id: string;
  name: string;
  type: string;
  balance: number;
}

export interface TaxItem {
  id: string;
  name: string;
  rate: number;
  appliesTo: string;
  active: boolean;
}

export interface FxItem {
  id: string;
  code: string;
  rate: number;
  updatedAt: string;
}

export interface DashboardData {
  kpis: {
    investedTotal: number;
    rentsMonth: number;
    rentsYear: number;
    chargesMonth: number;
    chargesYear: number;
    netResultMonth: number;
    netResultYear: number;
    occupancyRate: number | null;
    lateAmount: number;
    lateCount: number;
    portfolioValue: number;
    soldCount: number;
  };
  series: {
    month: string; // yyyy-MM
    label: string; // mars 2026
    rents: number;
    otherIn: number;
    out: number;
    net: number;
  }[];
  chargesByCategory: { category: string; label: string; amount: number }[];
  ranking: { id: string; name: string; net12m: number; netYield: number | null; type: string }[];
  upcomingDues: DueItem[];
  lateDues: DueItem[];
  alerts: AlertItem[];
  vacancy: { id: string; name: string; targetRent: number | null; vacantSince: string | null }[];
}

export interface AlertItem {
  id: string;
  kind: "DOC_EXPIRY" | "LEASE_END" | "CHARGE_TO_PAY" | "LATE_RENT";
  severity: "info" | "warning" | "danger";
  title: string;
  detail: string;
  date?: string | null;
  link?: { view: string; id?: string } | null;
}

/** Entrée du journal d'audit — GET /api/audit */
export interface AuditLogItem {
  id: string;
  at: string;
  userName?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  label?: string | null;
  details?: string | null;
}

/** Utilisateur de l'agence — GET /api/users (réservé admin) */
export interface UserAdminItem {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  ownerId?: string | null;
  ownerName?: string | null;
  createdAt: string;
}

export interface AiAction {
  type: string;
  label: string;
  payload?: Record<string, unknown>;
}

export interface AiChatResponse {
  answer: string;
  sources: string[];
  actions: AiAction[];
  confidence: number;
}
