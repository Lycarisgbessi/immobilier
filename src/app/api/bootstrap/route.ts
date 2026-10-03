import { NextResponse } from "next/server";
import { getAgency } from "@/lib/agency";

/**
 * Endpoint public (pré-authentification) : expose UNIQUEMENT l'identité
 * visuelle de l'agence pour l'écran de connexion et l'habillage.
 * Toute donnée métier (utilisateurs, comptes, taxes, taux) exige une session
 * via /api/auth/session, /api/users et /api/settings.
 */
export async function GET() {
  try {
    const agency = await getAgency();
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
        lockedUntil: agency.lockedUntil,
      },
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}
