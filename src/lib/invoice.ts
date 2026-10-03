// Helpers facturation — numérotation séquentielle et lignes
import { Prisma, PrismaClient } from "@prisma/client";

type TxClient = Prisma.TransactionClient | PrismaClient;

export async function nextInvoiceNumber(
  client: TxClient,
  agencyId: string,
  type: string
): Promise<string> {
  const agency = await client.agency.update({
    where: { id: agencyId },
    data: { invoiceCounter: { increment: 1 } },
  });
  const prefix =
    type === "RECEIPT"
      ? agency.receiptPrefix
      : type === "CREDIT"
        ? "AV"
        : agency.invoicePrefix;
  const year = new Date().getFullYear();
  return `${prefix}-${year}-${String(agency.invoiceCounter).padStart(4, "0")}`;
}

export function monthLabelFr(d: Date): string {
  return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(d);
}
