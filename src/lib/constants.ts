// Constantes métier — libellés français et options de formulaires (source unique)

export const PROPERTY_TYPES: Record<string, string> = {
  LAND: "Terrain",
  VILLA: "Villa",
  HOUSE: "Maison",
  BUILDING: "Immeuble",
  APARTMENT: "Appartement",
  OFFICE: "Bureau",
  SHOP: "Boutique",
  WAREHOUSE: "Entrepôt",
  OTHER: "Autre",
};

export const PROPERTY_STATUS: Record<string, string> = {
  ACQUIRING: "En acquisition",
  CONSTRUCTION: "En construction",
  AVAILABLE: "Disponible",
  RENTED: "Loué",
  PARTIALLY_RENTED: "Partiellement loué",
  FOR_SALE: "En vente",
  SOLD: "Vendu",
  WORKS: "En travaux",
};

export const PROPERTY_PURPOSE: Record<string, string> = {
  SALE: "Vente",
  RENTAL: "Location",
  PERSONAL: "Usage personnel",
  PENDING: "À définir",
};

export const ACQUISITION_MODES: Record<string, string> = {
  PURCHASE: "Achat",
  CONSTRUCTION: "Construction",
  INHERITANCE: "Héritage",
  GIFT: "Donation",
  OTHER: "Autre",
};

export const COST_CATEGORIES: Record<string, string> = {
  PURCHASE: "Prix d'achat",
  LAND: "Terrain",
  NOTARY: "Frais de notaire",
  REGISTRATION: "Droits d'enregistrement",
  AGENCY: "Frais d'agence",
  CONSTRUCTION: "Gros œuvre / construction",
  MATERIALS: "Matériaux",
  LABOR: "Main-d'œuvre",
  ARCHITECT: "Honoraires architecte / ingénieur",
  PERMIT: "Autorisations / permis",
  RENOVATION: "Travaux / rénovation",
  FINANCING: "Financement / intérêts",
  OTHER: "Autres frais",
};

export const CHARGE_CATEGORIES: Record<string, string> = {
  SECURITY: "Gardiennage",
  GENERATOR: "Groupe électrogène / carburant",
  MAINTENANCE: "Entretien",
  REPAIR: "Réparations",
  WATER: "Eau",
  ELECTRICITY: "Électricité",
  INTERNET: "Internet",
  INSURANCE: "Assurance",
  TAXES: "Taxes et impôts fonciers",
  CLEANING: "Nettoyage",
  GARDEN: "Jardinage",
  MANAGEMENT: "Honoraires de gestion",
  SYNDIC: "Syndic",
  OTHER: "Autres",
};

export const CHARGE_FREQUENCIES: Record<string, string> = {
  ONE_TIME: "Ponctuelle",
  MONTHLY: "Mensuelle",
  QUARTERLY: "Trimestrielle",
  YEARLY: "Annuelle",
};

export const DOC_CATEGORIES: Record<string, string> = {
  TITLE_DEED: "Titre foncier",
  PURCHASE_ACT: "Acte d'achat",
  BUILDING_PERMIT: "Permis de construire",
  PLANS: "Plans",
  CERTIFICATE: "Certificat",
  ATTESTATION: "Attestation",
  INSURANCE: "Assurance",
  DIAGNOSTIC: "Diagnostic",
  TAX_RECEIPT: "Quittance de taxe",
  LEASE_CONTRACT: "Contrat de bail",
  INVENTORY: "État des lieux",
  SALE_DOC: "Document de vente",
  OTHER: "Autres",
};

export const PAYMENT_METHODS: Record<string, string> = {
  CASH: "Espèces",
  TRANSFER: "Virement",
  CHECK: "Chèque",
  MOBILE_MONEY: "Mobile money",
};

export const LEASE_STATUS: Record<string, string> = {
  DRAFT: "Brouillon",
  ACTIVE: "Actif",
  TO_RENEW: "À renouveler",
  TERMINATED: "Résilié",
  ENDED: "Terminé",
};

export const LEASE_FREQUENCIES: Record<string, string> = {
  MONTHLY: "Mensuel",
  QUARTERLY: "Trimestriel",
  YEARLY: "Annuel",
};

export const RENEWAL_MODES: Record<string, string> = {
  TACIT: "Tacite reconduction",
  FIXED: "Terme fixe",
};

export const DUE_STATUS: Record<string, string> = {
  UPCOMING: "À venir",
  PAID: "Payé",
  PARTIAL: "Partiel",
  LATE: "En retard",
};

export const INVOICE_TYPES: Record<string, string> = {
  INVOICE: "Facture",
  RECEIPT: "Quittance",
  PROFORMA: "Facture proforma",
  CREDIT: "Avoir",
  CHARGES: "Refacturation de charges",
};

export const INVOICE_STATUS: Record<string, string> = {
  DRAFT: "Brouillon",
  ISSUED: "Émise",
  PAID: "Payée",
  PARTIAL: "Partiellement payée",
  CANCELLED: "Annulée",
};

export const SALE_STATUS: Record<string, string> = {
  LISTED: "Mise en vente",
  SOLD: "Vendu",
  CANCELLED: "Annulée",
};

export const SALE_PAYMENT_MODES: Record<string, string> = {
  CASH: "Comptant",
  INSTALLMENTS: "Échelonné",
};

export const ACCOUNT_TYPES: Record<string, string> = {
  CASH: "Caisse",
  BANK: "Banque",
  MOBILE_MONEY: "Mobile money",
};

export const USER_ROLES: Record<string, string> = {
  SUPERADMIN: "Super-administrateur",
  ADMIN: "Administrateur",
  OWNER: "Propriétaire",
  MANAGER: "Gestionnaire",
  ACCOUNTANT: "Comptable",
};

export const TX_TYPES: Record<string, string> = {
  IN: "Entrée",
  OUT: "Sortie",
};

export const OWNER_TYPES: Record<string, string> = {
  INDIVIDUAL: "Personne physique",
  COMPANY: "Entreprise",
};

export const TENANT_TYPES: Record<string, string> = {
  INDIVIDUAL: "Personne physique",
  COMPANY: "Entreprise",
};

/** Couleurs de badges — sobres, désaturées */
export const badgeTone = {
  neutral: "bg-secondary text-secondary-foreground border-border",
  success: "bg-success/10 text-success border-success/25",
  warning: "bg-warning/10 text-warning border-warning/25",
  danger: "bg-destructive/10 text-destructive border-destructive/25",
  accent: "bg-primary/10 text-primary border-primary/25",
} as const;

export type BadgeTone = keyof typeof badgeTone;

export const PROPERTY_STATUS_TONE: Record<string, BadgeTone> = {
  ACQUIRING: "neutral",
  CONSTRUCTION: "warning",
  AVAILABLE: "success",
  RENTED: "accent",
  PARTIALLY_RENTED: "warning",
  FOR_SALE: "accent",
  SOLD: "neutral",
  WORKS: "warning",
};

export const DUE_STATUS_TONE: Record<string, BadgeTone> = {
  UPCOMING: "neutral",
  PAID: "success",
  PARTIAL: "warning",
  LATE: "danger",
};

export const LEASE_STATUS_TONE: Record<string, BadgeTone> = {
  DRAFT: "neutral",
  ACTIVE: "success",
  TO_RENEW: "warning",
  TERMINATED: "danger",
  ENDED: "neutral",
};

export const INVOICE_STATUS_TONE: Record<string, BadgeTone> = {
  DRAFT: "neutral",
  ISSUED: "accent",
  PAID: "success",
  PARTIAL: "warning",
  CANCELLED: "danger",
};

export const CHARGE_STATUS_TONE: Record<string, BadgeTone> = {
  TO_PAY: "warning",
  PAID: "success",
};

export const SALE_STATUS_TONE: Record<string, BadgeTone> = {
  LISTED: "accent",
  SOLD: "success",
  CANCELLED: "danger",
};

/** Checklist documentaire indicative par type de bien */
export const DOC_CHECKLIST: Record<string, string[]> = {
  LAND: ["TITLE_DEED", "PURCHASE_ACT", "TAX_RECEIPT", "PLANS"],
  VILLA: ["TITLE_DEED", "PURCHASE_ACT", "BUILDING_PERMIT", "INSURANCE", "PLANS", "TAX_RECEIPT"],
  HOUSE: ["TITLE_DEED", "PURCHASE_ACT", "INSURANCE", "TAX_RECEIPT"],
  BUILDING: ["TITLE_DEED", "PURCHASE_ACT", "BUILDING_PERMIT", "PLANS", "INSURANCE", "TAX_RECEIPT", "LEASE_CONTRACT"],
  APARTMENT: ["LEASE_CONTRACT", "INVENTORY", "PLANS"],
  OFFICE: ["LEASE_CONTRACT", "INVENTORY", "INSURANCE"],
  SHOP: ["LEASE_CONTRACT", "INVENTORY"],
  WAREHOUSE: ["TITLE_DEED", "INSURANCE"],
  OTHER: [],
};

export function label(map: Record<string, string>, key?: string | null): string {
  if (!key) return "—";
  return map[key] ?? key;
}
