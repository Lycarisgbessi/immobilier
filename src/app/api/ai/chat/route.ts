import { NextRequest, NextResponse } from "next/server";
import ZAI from "z-ai-web-dev-sdk";
import { db } from "@/lib/db";
import { getScope } from "@/lib/agency";
import { computeAllMetrics } from "@/lib/calc";
import { PROPERTY_TYPES } from "@/lib/constants";
import { fmtMoney, fmtDate } from "@/lib/format";
import type { AiChatResponse, AiAction } from "@/lib/types";

const DAY = 86400000;

function buildContext(agencyId: string, ownerId: string | null): Promise<string> {
  return (async () => {
    const now = new Date();
    // Cloisonnement propriétaire : le contexte IA est limité à son périmètre
    // (biens possédés + unités rattachées), sinon agence entière (staff)
    const selfScope = ownerId ? { OR: [{ ownerId }, { parent: { ownerId } }] } : {};
    const propertyIds = ownerId
      ? (
          await db.property.findMany({
            where: { agencyId, ...selfScope },
            select: { id: true },
          })
        ).map((p) => p.id)
      : null;
    const [agency, properties, dues, leases, charges, tenants] = await Promise.all([
      db.agency.findFirst({ where: { id: agencyId } }),
      db.property.findMany({ where: { agencyId, ...selfScope } }),
      db.due.findMany({
        where: { agencyId, ...(propertyIds ? { propertyId: { in: propertyIds } } : {}) },
        include: {
          lease: { select: { property: { select: { name: true } }, tenant: { select: { name: true } } } },
        },
      }),
      db.lease.findMany({
        where: { agencyId, status: "ACTIVE", ...(propertyIds ? { propertyId: { in: propertyIds } } : {}) },
        include: { property: { select: { name: true } }, tenant: { select: { name: true } } },
      }),
      db.charge.findMany({
        where: {
          agencyId,
          date: { gte: new Date(now.getTime() - 365 * DAY) },
          ...(propertyIds ? { propertyId: { in: propertyIds } } : {}),
        },
      }),
      db.tenant.findMany({
        where: {
          agencyId,
          ...(propertyIds ? { leases: { some: { propertyId: { in: propertyIds } } } } : {}),
        },
      }),
    ]);
    const bundle = await computeAllMetrics(agencyId);

    const props = properties
      .filter((p) => !p.parentId)
      .map((p) => {
        const m = bundle.metrics.get(p.id)!;
        return {
          nom: p.name,
          type: PROPERTY_TYPES[p.type] ?? p.type,
          statut: p.status,
          coutRevient: Math.round(m.costsTotal),
          charges12m: Math.round(m.charges12m),
          loyers12m: Math.round(m.rents12m),
          resultatNet12m: Math.round(m.rents12m - m.charges12m),
          rendementNet: m.netYield != null ? +(m.netYield * 100).toFixed(1) : null,
          amortMois: m.amortMonths,
          occupation: m.occupancyRate != null ? +(m.occupancyRate * 100).toFixed(0) : null,
          loyerCible: p.targetRent,
          vacanceMensuel: Math.round(m.vacancyLossMonthly),
          plusValue: m.capitalGain != null ? Math.round(m.capitalGain) : null,
          unitees: m.unitCount,
          valeurEstimee: p.currentValue,
        };
      });

    const late = dues
      .filter((d) => d.status === "LATE" || d.status === "PARTIAL")
      .slice(0, 12)
      .map((d) => ({
        locataire: d.lease?.tenant?.name,
        bien: d.lease?.property?.name,
        echeance: fmtDate(d.dueDate),
        du: Math.round(d.amount - d.paidAmount),
        statut: d.status,
      }));

    const vacants = properties
      .filter((p) => p.parentId && !bundle.metrics.get(p.id)?._hasActiveLease)
      .map((p) => ({ nom: p.name, loyerCible: p.targetRent }));

    const finBaux = leases
      .filter((l) => new Date(l.endDate) <= new Date(now.getTime() + 90 * DAY))
      .map((l) => ({ bien: l.property?.name, locataire: l.tenant?.name, fin: fmtDate(l.endDate) }));

    const chargesByCat: Record<string, number> = {};
    for (const c of charges) {
      chargesByCat[c.category] = (chargesByCat[c.category] ?? 0) + c.amount * (c.rate || 1);
    }

    const risques = tenants.map((t) => {
      const lateCount = dues.filter(
        (d) => d.tenantId === t.id && (d.status === "LATE" || d.status === "PARTIAL")
      ).length;
      return lateCount > 0 ? { locataire: t.name, retards: lateCount } : null;
    }).filter(Boolean);

    return JSON.stringify({
      agence: agency?.name,
      devise: "GNF",
      biens: props,
      loyersEnRetard: late,
      unitesVacantes: vacants,
      finsDeBailProches: finBaux,
      chargesParCategorie: chargesByCat,
      locatairesARisque: risques,
      dateDuJour: fmtDate(now),
    });
  })();
}

const SYSTEM_PROMPT = `Tu es l'assistant IA de "Domaine", une plateforme de gestion immobilière haut de gamme.
Tu réponds en français, avec précision, sobriété et élégance. Tu t'appuies UNIQUEMENT sur les données
du contexte fourni (format JSON). Règles :
- Cite des chiffres exacts en GNF (séparateurs d'espaces, ex. 1 250 000 GNF) et les noms des biens/locataires concernés.
- Structure tes réponses en phrases courtes ; utilise des listes à tirets si utile. Pas de markdown lourd (pas de tableaux).
- Si l'information manque dans le contexte, dis-le clairement et propose ce qu'il faudrait renseigner.
- Tu peux proposer 0 à 3 actions à valider par l'utilisateur (l'utilisateur DOIT toujours valider) :
  types possibles : "create_lease", "record_payment", "create_property", "send_reminder", "open_view".
- Ne promets jamais d'envoi automatique (e-mail/SMS/WhatsApp) : l'agence transmet elle-même les documents.
- Réponds STRICTEMENT en JSON valide selon ce schéma :
{"answer": "texte de la réponse", "sources": ["nom de bien ou de locataire concerné"], "actions": [{"type": "...", "label": "..."}], "confidence": 0.0 à 1.0}`;

export async function POST(req: NextRequest) {
  try {
    // Habilitation : session obligatoire + périmètre (cloisonnement OWNER)
    const { agencyId, ownerId } = await getScope();
    const { question } = await req.json();
    if (!question || String(question).trim().length < 2) {
      return NextResponse.json({ error: "Question requise" }, { status: 400 });
    }

    const context = await buildContext(agencyId, ownerId);
    const userMessage = `Données du portefeuille (JSON) :\n${context}\n\nQuestion : ${String(question)}`;

    let lastError: unknown = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const zai = await ZAI.create();
        const completion = await zai.chat.completions.create({
          messages: [
            { role: "assistant", content: SYSTEM_PROMPT },
            { role: "user", content: userMessage },
          ],
          thinking: { type: "disabled" },
        });
        const raw = completion.choices[0]?.message?.content ?? "";
        if (!raw.trim()) throw new Error("Réponse vide du modèle");
        // Extraction du JSON (tolérante aux balises de code)
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        let parsed: AiChatResponse;
        if (jsonMatch) {
          parsed = JSON.parse(jsonMatch[0]);
        } else {
          parsed = { answer: raw, sources: [], actions: [], confidence: 0.4 };
        }
        const actions: AiAction[] = (parsed.actions ?? [])
          .slice(0, 3)
          .map((a) => ({ type: String(a.type ?? "open_view"), label: String(a.label ?? "Action") }));
        return NextResponse.json({
          answer: String(parsed.answer ?? "").slice(0, 4000),
          sources: (parsed.sources ?? []).slice(0, 6).map(String),
          actions,
          confidence: Math.max(0, Math.min(1, Number(parsed.confidence ?? 0.6))),
        } satisfies AiChatResponse);
      } catch (err) {
        lastError = err;
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
    console.error("[ai/chat] échec après 3 tentatives", lastError);
    return NextResponse.json(
      {
        answer:
          "L'assistant n'a pas pu répondre pour le moment (limite des modèles gratuits atteinte ou indisponibilité temporaire). Réessayez dans quelques instants.",
        sources: [],
        actions: [],
        confidence: 0,
      },
      { status: 200 }
    );
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de l'assistant IA" }, { status: 500 });
  }
}
