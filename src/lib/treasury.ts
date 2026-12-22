// Trésorerie — point d'entrée unique pour tout mouvement financier.
//
// INVARIANT : le solde d'un compte = somme de ses mouvements.
// Toute création/suppression de Tx passe par ces helpers, qui :
//   1. valident le compte dans l'agence (jamais de compte cross-agence) ;
//   2. ajustent le solde dans la même transaction ;
//   3. garantissent l'absence de mouvement fantôme à la suppression.
import { Prisma, PrismaClient } from "@prisma/client";
import { BusinessError } from "@/lib/errors";

type TxClient = Prisma.TransactionClient | PrismaClient;

export type TreasuryInput = {
  agencyId: string;
  propertyId?: string | null;
  accountId?: string | null;
  type: "IN" | "OUT";
  category?: string;
  label: string;
  /** Toujours positif — le signe est déduit du type. */
  amount: number;
  currency?: string;
  date: Date;
  refType?: string;
  refId?: string | null;
  notes?: string | null;
};

/** Référence des soldes d'ouverture (créés avec un compte, réversibles seuls). */
export const OPENING_REF_TYPE = "OPENING";
export const OPENING_LABEL = "Solde d'ouverture";

/**
 * Transaction interactive avec timeout MAÎTRISÉ. Le défaut Prisma (5 s) est
 * trop court quand l'application est hébergée loin de sa base (latence réseau
 * × nombre de requêtes dans la transaction) — 20 s laisse une large marge
 * tout en garantissant qu'un blocage libère la connexion.
 */
export function transaction<T>(
  db: PrismaClient,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  opts?: { timeoutMs?: number }
): Promise<T> {
  return db.$transaction(fn, {
    timeout: opts?.timeoutMs ?? 20_000,
    maxWait: 5_000,
  });
}

/**
 * Crée un mouvement IN/OUT et crédite/débite le compte rattaché.
 * Le compte est vérifié dans l'agence ; 404 sinon.
 */
export async function createTxWithBalance(tx: TxClient, input: TreasuryInput) {
  let accountId: string | null = null;
  if (input.accountId) {
    const account = await tx.account.findFirst({
      where: { id: input.accountId, agencyId: input.agencyId },
      select: { id: true },
    });
    if (!account) {
      throw new BusinessError("Compte introuvable dans cette agence", 404);
    }
    accountId = account.id;
  }
  const row = await tx.tx.create({
    data: {
      agencyId: input.agencyId,
      propertyId: input.propertyId ?? null,
      accountId,
      type: input.type,
      category: input.category || "OTHER",
      label: input.label,
      amount: input.amount,
      currency: input.currency || "GNF",
      date: input.date,
      refType: input.refType || "OTHER",
      refId: input.refId ?? null,
      notes: input.notes ?? null,
    },
  });
  if (accountId) {
    const signed = input.type === "IN" ? input.amount : -input.amount;
    await tx.account.update({
      where: { id: accountId },
      data: { balance: { increment: signed } },
    });
  }
  return row;
}

/**
 * Supprime un ou plusieurs mouvements en restaurant les soldes de leurs
 * comptes (aucun mouvement fantôme, aucun solde orphelin).
 */
export async function deleteTxWithBalance(
  tx: TxClient,
  where: {
    agencyId: string;
    id?: string;
    refType?: string;
    refId?: string;
    propertyId?: string;
  }
): Promise<number> {
  const rows = await tx.tx.findMany({ where });
  const deltas = new Map<string, number>();
  for (const t of rows) {
    if (!t.accountId) continue;
    deltas.set(
      t.accountId,
      (deltas.get(t.accountId) ?? 0) + (t.type === "IN" ? -t.amount : t.amount)
    );
  }
  for (const [accountId, delta] of deltas) {
    await tx.account.update({
      where: { id: accountId },
      data: { balance: { increment: delta } },
    });
  }
  if (where.id) {
    await tx.tx.delete({ where: { id: where.id } });
  } else {
    await tx.tx.deleteMany({ where });
  }
  return rows.length;
}

/**
 * Crée le mouvement de solde d'ouverture d'un compte (IN si solde positif,
 * OUT si négatif). Permet d'instancier un solde SANS casser l'invariant
 * « solde = Σ mouvements ».
 */
export async function createOpeningTx(
  tx: TxClient,
  args: { agencyId: string; accountId: string; balance: number; date?: Date }
) {
  if (!args.balance) return null;
  return createTxWithBalance(tx, {
    agencyId: args.agencyId,
    accountId: args.accountId,
    type: args.balance > 0 ? "IN" : "OUT",
    category: "OTHER",
    label: OPENING_LABEL,
    amount: Math.abs(args.balance),
    date: args.date ?? new Date(),
    refType: OPENING_REF_TYPE,
    refId: args.accountId,
    notes: "Solde initial du compte",
  });
}
