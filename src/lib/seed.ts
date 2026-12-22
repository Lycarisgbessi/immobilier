// Jeu de données de démonstration — agence immobilière à Conakry (GNF)
// Exécuté automatiquement au premier appel si la base est vide (idempotent).
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import { nextInvoiceNumber, monthLabelFr } from "@/lib/invoice";
import type { Property, Tenant } from "@prisma/client";

const DAY = 86400000;
const M = (n: number, day = 1) => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() - n, day);
};
const AHEAD = (n: number, day = 1) => M(-n, day);

const METHODS = ["TRANSFER", "TRANSFER", "CASH", "MOBILE_MONEY", "CHECK"];

let counter = 0;
const pick = () => METHODS[counter++ % METHODS.length];

export async function ensureSeed(): Promise<void> {
  // Production : aucune création automatique de comptes (même sur base vide).
  if (process.env.DISABLE_DEMO_SEED === "1" || process.env.DISABLE_DEMO_SEED === "true") {
    return;
  }
  const existing = await db.agency.findFirst();
  if (existing) return;

  const agency = await db.agency.create({
    data: {
      name: "Immobilière Kagna & Associés",
      monogram: "IK",
      accentColor: "#B08D57",
      currency: "GNF",
      address: "Immeuble Sky, Route du Niger, Kaloum — Conakry, Guinée",
      phone: "+224 622 00 00 00",
      email: "contact@kagna-immobilier.gn",
      status: "ACTIVE",
      plan: "PRO",
      maxProperties: 250,
      maxUsers: 15,
      legalMentions:
        "Immobilière Kagna & Associés SARL — RCCM / GN-KAL-2024-B-1234 — NIF 1234567 — Agrément N° 012/MCU/2024",
      invoicePrefix: "FA",
      receiptPrefix: "QU",
    },
  });
  const agencyId = agency.id;

  // Mot de passe stocké HASHÉ (scrypt) — jamais en clair
  await db.user.createMany({
    data: [
      { agencyId, name: "Directeur Général", email: "superadmin@kagna.gn", role: "SUPERADMIN", password: hashPassword("demo2026") },
      { agencyId, name: "Aïssatou Diallo", email: "admin@kagna.gn", role: "ADMIN", password: hashPassword("demo2026") },
      { agencyId, name: "Mamadou Camara", email: "gestion@kagna.gn", role: "MANAGER", password: hashPassword("demo2026") },
      { agencyId, name: "Fatoumata Barry", email: "compta@kagna.gn", role: "ACCOUNTANT", password: hashPassword("demo2026") },
      { agencyId, name: "Ousmane Keïta", email: "proprietaire@kagna.gn", role: "OWNER", password: hashPassword("demo2026") },
    ],
  });

  await db.tax.createMany({
    data: [
      { agencyId, name: "Taxe communale de location", rate: 1, appliesTo: "RENT", active: false },
      { agencyId, name: "TVA", rate: 18, appliesTo: "ALL", active: false },
    ],
  });

  await db.fxRate.createMany({
    data: [
      { agencyId, code: "USD", rate: 8600 },
      { agencyId, code: "EUR", rate: 9350 },
    ],
  });

  const [caisse, banque, momo] = await Promise.all([
    db.account.create({ data: { agencyId, name: "Caisse principale", type: "CASH" } }),
    db.account.create({ data: { agencyId, name: "Compte bancaire — BICIGUI", type: "BANK" } }),
    db.account.create({ data: { agencyId, name: "Orange Money Pro", type: "MOBILE_MONEY" } }),
  ]);
  const accounts = [caisse.id, banque.id, momo.id];
  const accFor = (method: string) =>
    method === "CASH" ? caisse.id : method === "MOBILE_MONEY" ? momo.id : banque.id;

  // ————— Propriétaires —————
  const [oSylla, oSci, oKeita] = await Promise.all([
    db.owner.create({
      data: {
        agencyId, name: "Famille Sylla", type: "INDIVIDUAL",
        email: "famille.sylla@example.gn", phone: "+224 621 11 22 33",
        address: "Ratoma, Conakry", notes: "Sous mandat de gestion exclusif.",
      },
    }),
    db.owner.create({
      data: {
        agencyId, name: "SCI Kaloum Estate", type: "COMPANY",
        email: "contact@kaloumestate.gn", phone: "+224 664 55 66 77",
        address: "Kaloum, Conakry",
      },
    }),
    db.owner.create({
      data: {
        agencyId, name: "Ousmane Keïta", type: "INDIVIDUAL",
        email: "proprietaire@kagna.gn", phone: "+224 628 44 55 66",
        address: "Kipé, Conakry",
      },
    }),
  ]);

  // Lien utilisateur de rôle OWNER ↔ entité Owner (cloisonnement du périmètre de lecture) :
  // l'utilisateur proprietaire@kagna.gn (« Ousmane Keïta ») est relié au propriétaire du même nom
  // (même nom, même email — correspondance non ambiguë) : Villa Kipé et Terrain Sonfonia.
  await db.user.update({
    where: { email: "proprietaire@kagna.gn" },
    data: { ownerId: oKeita.id },
  });

  // ————— Biens —————
  const immeuble = await db.property.create({
    data: {
      agencyId, ownerId: oSci.id, name: "Immeuble Kaloum", reference: "IMM-KLM-01",
      type: "BUILDING", address: "Avenue de la République, Kaloum", city: "Conakry",
      gpsLat: 9.5092, gpsLng: -13.7122, areaSqm: 960, rooms: 0,
      description:
        "Immeuble de rapport de 4 niveaux — 8 appartements (R+3), deux par étage, ascenseur, groupe électrogène, gardiennage 24 h.",
      photoUrl: "/photos/immeuble.jpg", purpose: "RENTAL", status: "PARTIALLY_RENTED",
      acquisitionMode: "PURCHASE", currentValue: 3200000000,
    },
  });
  const villaRiviera = await db.property.create({
    data: {
      agencyId, ownerId: oSylla.id, name: "Villa Riviera", reference: "VIL-RIV-02",
      type: "VILLA", address: "Riviera Palm Beach, Ratoma", city: "Conakry",
      gpsLat: 9.596, gpsLng: -13.623, areaSqm: 420, rooms: 6,
      description:
        "Villa duplex F6 avec piscine, jardin et annexe — quartier résidentiel sécurisé de la Riviera.",
      photoUrl: "/photos/villa-riviera.jpg", purpose: "RENTAL", status: "RENTED",
      acquisitionMode: "PURCHASE", targetRent: 12000000, currentValue: 1100000000,
    },
  });
  const villaKipe = await db.property.create({
    data: {
      agencyId, ownerId: oKeita.id, name: "Villa Kipé", reference: "VIL-KPE-03",
      type: "VILLA", address: "Kipé, Commune de Ratoma", city: "Conakry",
      gpsLat: 9.5638, gpsLng: -13.6389, areaSqm: 350, rooms: 5,
      description: "Villa F5 moderne avec garage — vendue meublée.",
      photoUrl: "/photos/villa-kipe.jpg", purpose: "SALE", status: "SOLD",
      acquisitionMode: "PURCHASE", currentValue: null,
    },
  });
  const boutique = await db.property.create({
    data: {
      agencyId, ownerId: oSylla.id, name: "Boutique Matam", reference: "BOUT-MTM-04",
      type: "SHOP", address: "Marché Madina extension, Matam", city: "Conakry",
      gpsLat: 9.5372, gpsLng: -13.6788, areaSqm: 45, rooms: 1,
      description: "Local commercial avec mezzanine, forte passage sur axe principal.",
      photoUrl: "/photos/boutique.jpg", purpose: "RENTAL", status: "AVAILABLE",
      acquisitionMode: "PURCHASE", targetRent: 2500000, currentValue: 380000000,
    },
  });
  const terrain = await db.property.create({
    data: {
      agencyId, ownerId: oKeita.id, name: "Terrain Sonfonia", reference: "TER-SNF-05",
      type: "LAND", address: "Sonfonia Gare", city: "Conakry",
      gpsLat: 9.6321, gpsLng: -13.5872, areaSqm: 800,
      description: "Parcelle viabilisée de 800 m² — destinée à un projet résidentiel.",
      photoUrl: "/photos/terrain.jpg", purpose: "PENDING", status: "AVAILABLE",
      acquisitionMode: "PURCHASE", currentValue: 260000000,
    },
  });
  const bureaux = await db.property.create({
    data: {
      agencyId, ownerId: oSci.id, name: "Bureaux Almamya", reference: "BUR-ALM-06",
      type: "OFFICE", address: "Almamya, Route Le Prince", city: "Conakry",
      gpsLat: 9.5451, gpsLng: -13.6753, areaSqm: 260, rooms: 8,
      description: "Plateau de bureaux climatisé, 8 pièces, salle de réunion, parking 6 places.",
      photoUrl: "/photos/bureaux.jpg", purpose: "RENTAL", status: "RENTED",
      acquisitionMode: "PURCHASE", targetRent: 15000000, currentValue: 2100000000,
    },
  });

  // ————— Unités de l'immeuble (4 niveaux × 2) —————
  const unitNames = ["1A", "1B", "2A", "2B", "3A", "3B", "4A", "4B"];
  const unitTargets = [3800000, 3500000, 4000000, 3800000, 4200000, 4500000, 4600000, 4600000];
  const units: Property[] = [];
  for (let i = 0; i < 8; i++) {
    const level = Math.floor(i / 2) + 1;
    const u = await db.property.create({
      data: {
        agencyId, parentId: immeuble.id, name: `Appartement ${unitNames[i]}`,
        reference: `IMM-KLM-01-${unitNames[i]}`, type: "APARTMENT",
        areaSqm: level === 4 ? 130 : 110, rooms: level === 4 ? 4 : 3, level,
        description: `Appartement ${unitNames[i]} — ${level === 4 ? "attique" : `${level}${level === 1 ? "er" : "e"} étage`}, balcon, cuisine équipée.`,
        purpose: "RENTAL", status: "AVAILABLE",
        targetRent: unitTargets[i],
      },
    });
    units.push(u);
  }
  // Statuts des unités seront recalculés ci-dessous après création des baux.

  // ————— Locataires —————
  const tenantsData = [
    { name: "Mariama Bah", type: "INDIVIDUAL", phone: "+224 622 10 20 30", email: "mariama.bah@example.gn", profession: "Commerçante", employer: "Société Bah & Frères", idNumber: "C-1020304" },
    { name: "Ibrahima Sory Camara", type: "INDIVIDUAL", phone: "+224 664 20 30 40", email: "is.camara@example.gn", profession: "Ingénieur", employer: "SOTRAGUI", guarantor: "Elhadj Mamadi Camara" },
    { name: "Aissata Barry", type: "INDIVIDUAL", phone: "+224 621 30 40 50", email: "aissata.barry@example.gn", profession: "Médecin", employer: "Clinique Ambroise Paré" },
    { name: "Sara Koulibaly", type: "INDIVIDUAL", phone: "+224 628 40 50 60", email: "sara.k@example.gn", profession: "Consultante", employer: "KPMG Guinée" },
    { name: "Groupe Fouta Trading SA", type: "COMPANY", phone: "+224 655 50 60 70", email: "admin@foutatrading.gn", employer: "—", idNumber: "RCCM GN-KAL-2019-B-4567" },
    { name: "Thierno Souleymane Diallo", type: "INDIVIDUAL", phone: "+224 664 60 70 80", email: "ts.diallo@example.gn", profession: "Banquier", employer: "Ecobank Guinée", guarantor: "Mme Kadiatou Diallo" },
    { name: "Cellcom Guinée SA", type: "COMPANY", phone: "+224 622 70 80 90", email: "immobilier@cellcom.gn", employer: "—", idNumber: "RCCM GN-KAL-2011-B-0099" },
    { name: "Mamadou Lamine Sy", type: "INDIVIDUAL", phone: "+224 621 80 90 10", email: "ml.sy@example.gn", profession: "Enseignant", employer: "Lycée Katiroy" },
  ];
  const tenants: Tenant[] = [];
  for (const t of tenantsData) {
    tenants.push(await db.tenant.create({ data: { agencyId, ...t, address: "Conakry" } }));
  }

  // ————— Baux + échéanciers + paiements —————
  interface LeaseSpec {
    unitIdx: number; tenantIdx: number; rent: number; startMonthsAgo: number;
    durationMonths: number; status?: string; dueDay?: number;
    lateDues?: number[]; partialDue?: number; method?: string;
    propertyId?: string;
  }
  const leaseSpecs: LeaseSpec[] = [
    { unitIdx: 0, tenantIdx: 0, rent: 3800000, startMonthsAgo: 10, durationMonths: 24, dueDay: 5, lateDues: [] },
    { unitIdx: 1, tenantIdx: 1, rent: 3500000, startMonthsAgo: 8, durationMonths: 24, dueDay: 5, lateDues: [2] },
    { unitIdx: 2, tenantIdx: 2, rent: 4000000, startMonthsAgo: 9, durationMonths: 12, dueDay: 1, lateDues: [1, 3], partialDue: 1 },
    { unitIdx: 4, tenantIdx: 3, rent: 4200000, startMonthsAgo: 7, durationMonths: 12, dueDay: 5 },
    { unitIdx: 5, tenantIdx: 4, rent: 4500000, startMonthsAgo: 6, durationMonths: 24, dueDay: 10 },
    { unitIdx: 3, tenantIdx: 7, rent: 3800000, startMonthsAgo: 15, durationMonths: 12, status: "ENDED" },
    { unitIdx: -1, tenantIdx: 5, rent: 12000000, startMonthsAgo: 11, durationMonths: 36, dueDay: 1, propertyId: villaRiviera.id, lateDues: [0] },
    { unitIdx: -1, tenantIdx: 6, rent: 15000000, startMonthsAgo: 9, durationMonths: 24, dueDay: 1, propertyId: bureaux.id },
  ];

  const now = new Date();
  for (const spec of leaseSpecs) {
    const propertyId = spec.propertyId ?? units[spec.unitIdx].id;
    const start = M(spec.startMonthsAgo, spec.dueDay ?? 1);
    const end = new Date(start);
    end.setMonth(end.getMonth() + spec.durationMonths);
    const status = spec.status ?? "ACTIVE";
    const lease = await db.lease.create({
      data: {
        agencyId, propertyId, tenantId: tenants[spec.tenantIdx].id,
        startDate: start, endDate: end, renewal: "TACIT",
        rentAmount: spec.rent, chargesAmount: 0, currency: "GNF",
        frequency: "MONTHLY", dueDay: spec.dueDay ?? 1,
        deposit: spec.rent * 2, advance: 0, chargesIncluded: false,
        status, notes: null,
      },
    });
    if (status === "ACTIVE") {
      await db.property.update({ where: { id: propertyId }, data: { status: "RENTED" } });
    }

    // Échéancier : du premier échéancier au mois +2
    const k = 0;
    for (let d = new Date(start); d <= AHEAD(2); ) {
      const dueDate = new Date(d);
      const isPast = dueDate < now;
      let paidAmount = 0;
      let st = "UPCOMING";
      if (isPast) {
        const monthsAgo = Math.round((now.getTime() - dueDate.getTime()) / (30.44 * DAY));
        const forced = spec.lateDues?.includes(monthsAgo);
        if (spec.partialDue === monthsAgo && !forced) {
          paidAmount = Math.round(spec.rent * 0.6);
          st = "PARTIAL";
        } else if (forced) {
          paidAmount = 0;
          st = "LATE";
        } else {
          paidAmount = spec.rent;
          st = "PAID";
        }
      }
      const due = await db.due.create({
        data: {
          agencyId, leaseId: lease.id, propertyId, tenantId: tenants[spec.tenantIdx].id,
          dueDate, amount: spec.rent, paidAmount, status: st,
        },
      });
      if (st === "PAID" || st === "PARTIAL") {
        const method = pick();
        const payDate = new Date(Math.min(dueDate.getTime() + (1 + (counter % 3)) * DAY, now.getTime()));
        const invoiceNo = await nextInvoiceNumber(db, agencyId, "RECEIPT");
        const payment = await db.payment.create({
          data: {
            agencyId, leaseId: lease.id, dueId: due.id, propertyId,
            tenantId: tenants[spec.tenantIdx].id, amount: paidAmount, currency: "GNF",
            method, reference: method === "TRANSFER" ? `VIR-${100000 + counter}` : null,
            date: payDate, invoiceId: null,
          },
        });
        const invoice = await db.invoice.create({
          data: {
            agencyId, number: invoiceNo, type: "RECEIPT", leaseId: lease.id,
            tenantId: tenants[spec.tenantIdx].id, propertyId, paymentId: payment.id,
            date: payDate, periodLabel: monthLabelFr(dueDate), status: st === "PAID" ? "PAID" : "PARTIAL",
            subtotal: paidAmount, taxesJson: "[]", total: paidAmount, currency: "GNF",
            clientName: tenants[spec.tenantIdx].name,
            clientInfo: tenants[spec.tenantIdx].phone ?? "",
            linesJson: JSON.stringify([
              { label: `Loyer — ${monthLabelFr(dueDate)}`, amount: paidAmount },
            ]),
            notes: "Quittance de loyer — Immeuble Kaloum / bien loué",
          },
        });
        await db.payment.update({ where: { id: payment.id }, data: { invoiceId: invoice.id } });
        await db.tx.create({
          data: {
            agencyId, propertyId, accountId: accFor(method), type: "IN",
            category: "LOYER", label: `Loyer ${st === "PARTIAL" ? "partiel " : ""}— ${tenants[spec.tenantIdx].name}`,
            amount: paidAmount, currency: "GNF", date: payDate,
            refType: "RENT", refId: payment.id,
          },
        });
      }
      d = new Date(d.getFullYear(), d.getMonth() + 1, spec.dueDay ?? 1);
    }
  }

  // unités vacantes → AVAILABLE (2B vendue? non: 2B bail terminé, 4A/4B jamais louées)
  await db.property.update({ where: { id: units[3].id }, data: { status: "AVAILABLE" } });
  await db.property.update({ where: { id: units[6].id }, data: { status: "AVAILABLE" } });
  await db.property.update({ where: { id: units[7].id }, data: { status: "AVAILABLE" } });

  // ————— Coûts d'acquisition / travaux —————
  const costsData: [string, string, string, number, number, string?][] = [
    [immeuble.id, "PURCHASE", "Acquisition de l'immeuble Kaloum", 2400000000, 20],
    [immeuble.id, "NOTARY", "Frais de notaire — Maitre Souaré", 120000000, 20],
    [immeuble.id, "REGISTRATION", "Droits d'enregistrement", 48000000, 20],
    [immeuble.id, "AGENCY", "Commission d'intermédiation", 60000000, 20],
    [immeuble.id, "RENOVATION", "Rafraîchissement cages d'escalier + peinture", 45000000, 14],
    [villaRiviera.id, "PURCHASE", "Acquisition villa Riviera", 950000000, 18],
    [villaRiviera.id, "NOTARY", "Frais de notaire", 45000000, 18],
    [villaRiviera.id, "RENOVATION", "Rénovation piscine + clôture", 85000000, 12],
    [villaKipe.id, "PURCHASE", "Acquisition villa Kipé", 850000000, 16],
    [villaKipe.id, "NOTARY", "Frais de notaire", 40000000, 16],
    [villaKipe.id, "RENOVATION", "Cuisine et sanitaires neufs", 60000000, 13],
    [boutique.id, "PURCHASE", "Acquisition local commercial", 320000000, 22],
    [boutique.id, "NOTARY", "Frais de notaire", 15000000, 22],
    [terrain.id, "PURCHASE", "Acquisition parcelle Sonfonia", 210000000, 11],
    [terrain.id, "NOTARY", "Frais de mutation", 10000000, 11],
    [terrain.id, "PERMIT", "Certificat d'urbanisme", 5000000, 10],
    [bureaux.id, "PURCHASE", "Acquisition plateau bureaux", 1800000000, 19],
    [bureaux.id, "NOTARY", "Frais de notaire", 90000000, 19],
    [bureaux.id, "AGENCY", "Frais de recherche", 50000000, 19],
  ];
  for (const [propertyId, category, label, amount, monthsAgo, vendor] of costsData) {
    await db.cost.create({
      data: { agencyId, propertyId, category, label, amount, currency: "GNF", date: M(monthsAgo, 10), vendor },
    });
    await db.tx.create({
      data: {
        agencyId, propertyId, accountId: null, type: "OUT",
        category, label, amount, currency: "GNF", date: M(monthsAgo, 10),
        refType: "COST", notes: "Coût capitalisé — hors trésorerie",
      },
    });
  }

  // ————— Charges d'exploitation —————
  const chargesSeries: {
    propertyId: string; category: string; label: string; amount: number;
    months: number[]; supplier?: string; status?: string;
  }[] = [
    { propertyId: immeuble.id, category: "SECURITY", label: "Gardiennage 24 h", amount: 800000, months: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0], supplier: "Sécuris-GN" },
    { propertyId: immeuble.id, category: "ELECTRICITY", label: "Électricité parties communes + groupe", amount: 450000, months: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0], supplier: "EDG" },
    { propertyId: immeuble.id, category: "CLEANING", label: "Nettoyage communs", amount: 300000, months: [8, 7, 6, 5, 4, 3, 2, 1, 0] },
    { propertyId: immeuble.id, category: "REPAIR", label: "Réparation pompe surpresseur", amount: 2500000, months: [4] },
    { propertyId: immeuble.id, category: "TAXES", label: "Taxe foncière annuelle", amount: 6000000, months: [3], supplier: "DGI" },
    { propertyId: villaRiviera.id, category: "GARDEN", label: "Jardinage et piscine", amount: 500000, months: [9, 8, 7, 6, 5, 4, 3, 2, 1, 0], supplier: "Verts Jardins" },
    { propertyId: villaRiviera.id, category: "INSURANCE", label: "Assurance multirisque", amount: 3200000, months: [8] },
    { propertyId: villaKipe.id, category: "MAINTENANCE", label: "Entretien courant villa", amount: 400000, months: [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5] },
    { propertyId: villaKipe.id, category: "TAXES", label: "Taxe foncière", amount: 2100000, months: [3] },
    { propertyId: boutique.id, category: "ELECTRICITY", label: "Électricité boutique", amount: 150000, months: [6, 5, 4, 3, 2, 1, 0] },
    { propertyId: terrain.id, category: "TAXES", label: "Taxe parcelle non bâtie", amount: 1500000, months: [3] },
    { propertyId: bureaux.id, category: "SECURITY", label: "Gardiennage et vigie", amount: 900000, months: [9, 8, 7, 6, 5, 4, 3, 2, 1, 0] },
    { propertyId: bureaux.id, category: "MAINTENANCE", label: "Contrat climatisation", amount: 800000, months: [9, 6, 3, 0] },
    { propertyId: bureaux.id, category: "ELECTRICITY", label: "Électricité communs", amount: 350000, months: [9, 8, 7, 6, 5, 4, 3, 2, 1, 0] },
  ];
  for (const s of chargesSeries) {
    for (const m of s.months) {
      const status = m === 0 && s.category !== "TAXES" ? (s.propertyId === immeuble.id ? "PAID" : "TO_PAY") : "PAID";
      await db.charge.create({
        data: {
          agencyId, propertyId: s.propertyId, category: s.category, label: s.label,
          amount: s.amount, currency: "GNF", frequency: s.months.length > 1 ? "MONTHLY" : "ONE_TIME",
          date: M(m, 5), paidBy: "OWNER", rebillable: false, status,
          supplier: s.supplier, budget: s.months.length > 1 ? s.amount : null,
        },
      });
      // Sortie de trésorerie uniquement pour les charges réellement payées
      if (status === "PAID") {
        await db.tx.create({
          data: {
            agencyId, propertyId: s.propertyId, accountId: caisse.id, type: "OUT",
            category: s.category, label: s.label, amount: s.amount, currency: "GNF",
            date: M(m, 5), refType: "CHARGE",
          },
        });
      }
    }
  }

  // ————— Documents —————
  const docsData: [string, string, string, number, number | null, string?][] = [
    [immeuble.id, "TITLE_DEED", "Titre foncier — Kaloum Lot 42", 20, null],
    [immeuble.id, "PURCHASE_ACT", "Acte de vente notarié", 20, null],
    [immeuble.id, "BUILDING_PERMIT", "Permis de construire R+3", 22, null],
    [immeuble.id, "PLANS", "Plans architecte — niveaux 1 à 4", 21, null],
    [immeuble.id, "INSURANCE", "Assurance immeuble — Omnium", 5, 1.5, "Police n° 2024-8871"],
    [immeuble.id, "TAX_RECEIPT", "Quittance taxe foncière", 3, null],
    [villaRiviera.id, "TITLE_DEED", "Titre foncier — Riviera Lot 117", 18, null],
    [villaRiviera.id, "PURCHASE_ACT", "Acte de vente notarié", 18, null],
    [villaRiviera.id, "INSURANCE", "Assurance habitation + piscine", 8, 4, "Police n° 2025-2230"],
    [villaRiviera.id, "LEASE_CONTRACT", "Bail meublé — T. S. Diallo", 11, 25],
    [villaKipe.id, "SALE_DOC", "Compromis de vente", 6, null],
    [villaKipe.id, "SALE_DOC", "Acte définitif de vente", 4, null],
    [boutique.id, "TITLE_DEED", "Titre foncier boutique Matam", 22, null],
    [boutique.id, "LEASE_CONTRACT", "Ancien bail commercial", 14, 0.7],
    [terrain.id, "TITLE_DEED", "Titre foncier — Sonfonia Lot 8", 11, null],
    [terrain.id, "DIAGNOSTIC", "Étude géotechnique", 10, null],
    [bureaux.id, "TITLE_DEED", "Titre foncier Almamya", 19, null],
    [bureaux.id, "LEASE_CONTRACT", "Bail commercial — Cellcom Guinée", 9, 15],
    [bureaux.id, "INSURANCE", "Assurance bureaux", 7, 5],
  ];
  for (const [propertyId, category, name, monthsAgo, expiryMonths, comment] of docsData) {
    await db.doc.create({
      data: {
        agencyId, propertyId, category, name,
        docDate: M(monthsAgo, 12),
        expiryDate: expiryMonths != null ? AHEAD(expiryMonths, 15) : null,
        comment,
      },
    });
  }

  // ————— Vente réalisée : Villa Kipé —————
  await db.sale.create({
    data: {
      agencyId, propertyId: villaKipe.id, buyerName: "M. Sekou Traoré",
      buyerPhone: "+224 664 90 12 34", buyerEmail: "sekou.traore@example.gn",
      listPrice: 1350000000, listDate: M(7, 10), salePrice: 1250000000,
      saleDate: M(4, 18), fees: 25000000, paymentMode: "CASH", status: "SOLD",
      notes: "Vente au comptant, acte signé chez Maitre Souaré.",
    },
  });
  await db.tx.create({
    data: {
      agencyId, propertyId: villaKipe.id, accountId: banque.id, type: "IN",
      category: "VENTE", label: "Prix de vente — Villa Kipé", amount: 1250000000,
      currency: "GNF", date: M(4, 18), refType: "SALE",
    },
  });

  // ————— Soldes des comptes —————
  const txs = await db.tx.findMany({ where: { agencyId } });
  const balances: Record<string, number> = {};
  for (const t of txs) {
    if (!t.accountId) continue;
    balances[t.accountId] = (balances[t.accountId] ?? 0) + (t.type === "IN" ? t.amount : -t.amount);
  }
  for (const [accId, bal] of Object.entries(balances)) {
    await db.account.update({ where: { id: accId }, data: { balance: bal } });
  }

  console.log("[seed] Base de démonstration créée :", agency.name);
}
