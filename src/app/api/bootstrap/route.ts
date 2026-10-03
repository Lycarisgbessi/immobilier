import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgency } from "@/lib/agency";

export async function GET() {
  try {
    const agency = await getAgency();
    const [users, owners, taxes, fxRates, accounts] = await Promise.all([
      db.user.findMany({
        where: { agencyId: agency.id },
        select: { id: true, name: true, email: true, role: true },
        orderBy: { name: "asc" },
      }),
      db.owner.findMany({
        where: { agencyId: agency.id },
        orderBy: { name: "asc" },
        include: { _count: { select: { properties: true } } },
      }),
      db.tax.findMany({ where: { agencyId: agency.id }, orderBy: { name: "asc" } }),
      db.fxRate.findMany({ where: { agencyId: agency.id }, orderBy: { code: "asc" } }),
      db.account.findMany({ where: { agencyId: agency.id }, orderBy: { name: "asc" } }),
    ]);
    return NextResponse.json({
      agency: {
        id: agency.id,
        name: agency.name,
        monogram: agency.monogram,
        accentColor: agency.accentColor,
        currency: agency.currency,
        address: agency.address,
        phone: agency.phone,
        email: agency.email,
        legalMentions: agency.legalMentions,
        invoicePrefix: agency.invoicePrefix,
        receiptPrefix: agency.receiptPrefix,
      },
      users,
      owners: owners.map((o) => ({
        id: o.id, name: o.name, type: o.type, email: o.email, phone: o.phone,
        address: o.address, notes: o.notes, propertyCount: o._count.properties,
      })),
      taxes,
      fxRates,
      accounts,
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}
