import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgency } from "@/lib/agency";
import { getSessionUser, isAdmin } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";

async function requireAdmin(): Promise<NextResponse | null> {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
  if (!isAdmin(user.role)) {
    return NextResponse.json({ error: "Action réservée aux administrateurs" }, { status: 403 });
  }
  return null;
}

/**
 * Sauvegarde complète de l'agence : JSON téléchargeable (Content-Disposition
 * attachment). Les données binaires sont exclues (dataUrl des documents,
 * mots de passe des utilisateurs). Réservé aux ADMIN/SUPERADMIN.
 */
export async function GET() {
  try {
    const guard = await requireAdmin();
    if (guard) return guard;

    const agency = await getAgency();
    const agencyId = agency.id;

    const [
      users, owners, properties, docs, costs, charges, tenants,
      leases, dues, payments, invoices, sales, txs, accounts, taxes, fxRates, auditLogs,
      propertyPhotos, saleInstallments, incidents,
    ] = await Promise.all([
      // Utilisateurs SANS mot de passe
      db.user.findMany({
        where: { agencyId },
        select: { id: true, name: true, email: true, role: true, active: true, ownerId: true, createdAt: true },
        orderBy: { name: "asc" },
      }),
      db.owner.findMany({ where: { agencyId }, orderBy: { name: "asc" } }),
      db.property.findMany({ where: { agencyId }, orderBy: { createdAt: "asc" } }),
      // Documents SANS dataUrl (binaire inline exclu)
      db.doc.findMany({
        where: { agencyId },
        select: {
          id: true, agencyId: true, propertyId: true, name: true, category: true,
          fileName: true, mimeType: true, size: true, docDate: true, expiryDate: true,
          tags: true, comment: true, createdAt: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      db.cost.findMany({ where: { agencyId }, orderBy: { date: "asc" } }),
      db.charge.findMany({ where: { agencyId }, orderBy: { date: "asc" } }),
      db.tenant.findMany({ where: { agencyId }, orderBy: { name: "asc" } }),
      db.lease.findMany({ where: { agencyId }, orderBy: { startDate: "asc" } }),
      db.due.findMany({ where: { agencyId }, orderBy: { dueDate: "asc" } }),
      db.payment.findMany({ where: { agencyId }, orderBy: { date: "asc" } }),
      db.invoice.findMany({ where: { agencyId }, orderBy: { date: "asc" } }),
      db.sale.findMany({ where: { agencyId }, orderBy: { saleDate: "asc" } }),
      db.tx.findMany({ where: { agencyId }, orderBy: { date: "asc" } }),
      db.account.findMany({ where: { agencyId }, orderBy: { name: "asc" } }),
      db.tax.findMany({ where: { agencyId }, orderBy: { name: "asc" } }),
      db.fxRate.findMany({ where: { agencyId }, orderBy: { code: "asc" } }),
      // Journal d'audit : les 300 dernières entrées
      db.auditLog.findMany({
        where: { agencyId },
        orderBy: { createdAt: "desc" },
        take: 300,
      }),
      // Photos de biens SANS dataUrl (binaire inline exclu)
      db.propertyPhoto.findMany({
        where: { agencyId },
        select: { id: true, agencyId: true, propertyId: true, caption: true, sort: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      }),
      db.saleInstallment.findMany({ where: { agencyId }, orderBy: { dueDate: "asc" } }),
      db.incident.findMany({ where: { agencyId }, orderBy: { createdAt: "asc" } }),
    ]);

    const exportedAt = new Date();
    const payload = {
      exportedAt: exportedAt.toISOString(),
      version: 1,
      agency: {
        id: agency.id, name: agency.name, monogram: agency.monogram,
        accentColor: agency.accentColor, currency: agency.currency,
        address: agency.address, phone: agency.phone, email: agency.email,
        legalMentions: agency.legalMentions, invoicePrefix: agency.invoicePrefix,
        receiptPrefix: agency.receiptPrefix, invoiceCounter: agency.invoiceCounter,
        auditRetentionDays: agency.auditRetentionDays,
        lockedUntil: agency.lockedUntil,
      },
      users, owners, properties, docs, costs, charges, tenants,
      leases, dues, payments, invoices, sales, txs, accounts, taxes, fxRates, auditLogs,
      propertyPhotos, saleInstallments, incidents,
    };

    const ymd = `${exportedAt.getFullYear()}${String(exportedAt.getMonth() + 1).padStart(2, "0")}${String(exportedAt.getDate()).padStart(2, "0")}`;
    const safeName = agency.name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .toLowerCase() || "agence";

    await writeAudit(db, {
      action: "EXPORT",
      entity: "Agency",
      entityId: agency.id,
      label: `Sauvegarde exportée (${ymd})`,
      details: { users: users.length, properties: properties.length, txs: txs.length },
    });

    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="backup-${safeName}-${ymd}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur d'export de la sauvegarde" }, { status: 500 });
  }
}
