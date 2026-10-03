import type { PrismaClient, Prisma } from "@prisma/client";
import { getSessionUser } from "@/lib/auth";

type Db = PrismaClient | Prisma.TransactionClient;

export type AuditEntry = {
  action:
    | "CREATE"
    | "UPDATE"
    | "DELETE"
    | "LOGIN"
    | "LOGOUT"
    | "PAYMENT"
    | "STATUS"
    | "EXPORT"
    | "LOCK"
    | "IA";
  entity: string;
  entityId?: string | null;
  label?: string | null;
  details?: unknown;
};

/**
 * Journal d'audit en ajout seul. Ne doit JAMAIS interrompre une mutation métier :
 * les erreurs sont consignées en console et ignorées.
 */
export async function writeAudit(dbx: Db, entry: AuditEntry): Promise<void> {
  try {
    const user = await getSessionUser();
    let agencyId = user?.agencyId ?? null;
    if (!agencyId) {
      const agency = await (dbx as PrismaClient).agency.findFirst();
      agencyId = agency?.id ?? null;
    }
    if (!agencyId) return;
    await dbx.auditLog.create({
      data: {
        agencyId,
        userId: user?.id ?? null,
        userName: user?.name ?? null,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        label: entry.label ?? null,
        details: entry.details ? JSON.stringify(entry.details) : null,
      },
    });
  } catch (e) {
    console.error("[audit] écriture impossible", e);
  }
}
