// Statut locatif dynamique des immeubles parents.
// Le statut d'un immeuble (PARTIALLY_RENTED / RENTED / AVAILABLE) doit suivre
// l'occupation réelle de ses unités — il n'est plus figé par le seed.
import { Prisma, PrismaClient } from "@prisma/client";

type Db = Prisma.TransactionClient | PrismaClient;

/** Statuts que cette routine est autorisée à écraser (jamais SOLD/FOR_SALE/WORKS…). */
const OVERRIDABLE = ["AVAILABLE", "RENTED", "PARTIALLY_RENTED"];

/**
 * Recalcule le statut du parent (immeuble) d'une unité : compte les unités
 * louables (purpose RENTAL) et celles sous bail actif.
 * Appelé après toute création/résiliation de bail.
 */
export async function refreshParentRentalStatus(
  dbx: Db,
  agencyId: string,
  propertyId: string
): Promise<void> {
  try {
    const unit = await dbx.property.findFirst({
      where: { id: propertyId, agencyId },
      select: { id: true, parentId: true },
    });
    if (!unit?.parentId) return;

    const parent = await dbx.property.findFirst({
      where: { id: unit.parentId, agencyId },
      select: { id: true, type: true, status: true },
    });
    if (!parent || parent.type !== "BUILDING") return;
    if (!OVERRIDABLE.includes(parent.status)) return;

    const children = await dbx.property.findMany({
      where: { parentId: parent.id, agencyId },
      select: { id: true, purpose: true },
    });
    const rentable = children.filter((c) => c.purpose === "RENTAL" || c.purpose === "PENDING");
    if (rentable.length === 0) return;

    const activeLeases = await dbx.lease.count({
      where: {
        agencyId,
        status: "ACTIVE",
        propertyId: { in: rentable.map((c) => c.id) },
      },
    });

    const status =
      activeLeases === 0 ? "AVAILABLE" : activeLeases >= rentable.length ? "RENTED" : "PARTIALLY_RENTED";
    if (status !== parent.status) {
      await dbx.property.update({ where: { id: parent.id }, data: { status } });
    }
  } catch (e) {
    // Ne jamais bloquer l'opération appelante pour un recalcul cosmétique
    console.error("[property-status] refreshParentRentalStatus", e);
  }
}
