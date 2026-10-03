import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getScope } from "@/lib/agency";
import { runTemporalSync } from "@/lib/schedule";

export interface SearchHit {
  kind: "property" | "tenant" | "invoice" | "lease" | "due" | "owner" | "doc" | "sale";
  id: string;
  title: string;
  subtitle?: string | null;
  view: string;
  refId?: string;
}

const DUE_STATUS_FR: Record<string, string> = {
  UPCOMING: "à venir",
  LATE: "en retard",
  PARTIAL: "partiellement payée",
  PAID: "payée",
};

const PER_KIND_LIMIT = 8;

export async function GET(req: NextRequest) {
  try {
    const { agencyId, ownerId } = await getScope();
    // Statuts d'échéances à jour pour ne pas suggérer des retards fantômes
    await runTemporalSync(agencyId);

    const q = (req.nextUrl.searchParams.get("q") ?? "").trim().toLowerCase();
    if (q.length < 2) return NextResponse.json({ hits: [] as SearchHit[] });

    const selfScope = ownerId ? { OR: [{ ownerId }, { parent: { ownerId } }] } : {};
    const relScope = ownerId
      ? { property: { OR: [{ ownerId }, { parent: { ownerId } }] } }
      : {};
    const [properties, tenants, invoices, leases, owners, docs, sales, dues] = await Promise.all([
      db.property.findMany({
        where: { agencyId, ...selfScope },
        take: 50,
      }),
      db.tenant.findMany({
        where: {
          agencyId,
          ...(ownerId ? { leases: { some: { property: { OR: [{ ownerId }, { parent: { ownerId } }] } } } } : {}),
        },
        take: 200,
      }),
      db.invoice.findMany({ where: { agencyId, ...relScope }, orderBy: { date: "desc" }, take: 200 }),
      db.lease.findMany({
        where: { agencyId, ...relScope },
        include: { tenant: { select: { name: true } }, property: { select: { name: true } } },
        take: 300,
      }),
      // Registre des propriétaires : réservé au personnel (aucun résultat pour un OWNER)
      db.owner.findMany({ where: { agencyId, ...(ownerId ? { id: { in: [] } } : {}) }, take: 100 }),
      db.doc.findMany({
        where: { agencyId, ...relScope },
        select: { id: true, name: true, tags: true, comment: true, propertyId: true, category: true },
        take: 300,
      }),
      db.sale.findMany({
        where: { agencyId, ...relScope },
        include: { property: { select: { name: true } } },
        take: 100,
      }),
      db.due.findMany({
        where: { agencyId, ...relScope },
        orderBy: { dueDate: "desc" },
        take: 300,
        include: {
          lease: {
            select: { property: { select: { name: true } }, tenant: { select: { name: true } } },
          },
        },
      }),
    ]);

    const hits: SearchHit[] = [];

    // Biens (filtrés par périmètre propriétaire)
    for (const p of properties) {
      if (
        p.name.toLowerCase().includes(q) ||
        (p.reference ?? "").toLowerCase().includes(q) ||
        (p.city ?? "").toLowerCase().includes(q) ||
        (p.address ?? "").toLowerCase().includes(q)
      ) {
        hits.push({
          kind: "property", id: p.id,
          title: p.name,
          subtitle: [p.city, p.type].filter(Boolean).join(" · "),
          view: "properties", refId: p.id,
        });
      }
    }

    // Locataires
    for (const t of tenants) {
      if (t.name.toLowerCase().includes(q) || (t.phone ?? "").includes(q)) {
        hits.push({
          kind: "tenant", id: t.id, title: t.name, subtitle: "Locataire",
          view: "tenants", refId: t.id,
        });
      }
    }

    // Propriétaires (nom / téléphone / e-mail)
    for (const o of owners) {
      if (
        o.name.toLowerCase().includes(q) ||
        (o.phone ?? "").includes(q) ||
        (o.email ?? "").toLowerCase().includes(q)
      ) {
        hits.push({
          kind: "owner", id: o.id, title: o.name, subtitle: "Propriétaire",
          view: "properties", refId: o.id,
        });
      }
    }

    // Factures
    for (const inv of invoices) {
      if (inv.number.toLowerCase().includes(q) || (inv.clientName ?? "").toLowerCase().includes(q)) {
        hits.push({
          kind: "invoice", id: inv.id, title: inv.number,
          subtitle: `${inv.clientName ?? ""} · ${inv.total.toLocaleString("fr-FR")} GNF`,
          view: "invoices", refId: inv.id,
        });
      }
    }

    // Baux
    for (const l of leases) {
      if (
        (l.tenant?.name ?? "").toLowerCase().includes(q) ||
        (l.property?.name ?? "").toLowerCase().includes(q)
      ) {
        hits.push({
          kind: "lease", id: l.id,
          title: `Bail — ${l.property?.name ?? "bien"}`,
          subtitle: l.tenant?.name,
          view: "leases", refId: l.id,
        });
      }
    }

    // Échéances (via locataire / bien), triées par date décroissante
    for (const d of dues) {
      const tenantName = d.lease?.tenant?.name ?? "";
      const propertyName = d.lease?.property?.name ?? "";
      if (tenantName.toLowerCase().includes(q) || propertyName.toLowerCase().includes(q)) {
        hits.push({
          kind: "due", id: d.id,
          title: `Échéance — ${tenantName || "locataire"} · ${propertyName || "bien"} · ${d.amount.toLocaleString("fr-FR")} GNF`,
          subtitle: `${d.dueDate.toLocaleDateString("fr-FR")} · ${DUE_STATUS_FR[d.status] ?? d.status}`,
          view: "rents", refId: d.id,
        });
      }
    }

    // Documents (nom / tags / commentaire)
    for (const doc of docs) {
      if (
        doc.name.toLowerCase().includes(q) ||
        (doc.tags ?? "").toLowerCase().includes(q) ||
        (doc.comment ?? "").toLowerCase().includes(q)
      ) {
        hits.push({
          kind: "doc", id: doc.id, title: doc.name,
          subtitle: `Document${doc.category !== "OTHER" ? ` · ${doc.category}` : ""}`,
          view: "documents", refId: doc.id,
        });
      }
    }

    // Ventes (bien / acheteur) — hors périmètre propriétaire si cloisonné
    for (const s of sales) {
      if (ownerId && !properties.some((p) => p.id === s.propertyId)) continue;
      if (
        (s.property?.name ?? "").toLowerCase().includes(q) ||
        s.buyerName.toLowerCase().includes(q)
      ) {
        hits.push({
          kind: "sale", id: s.id,
          title: `Vente — ${s.property?.name ?? "bien"}`,
          subtitle: `${s.buyerName} · ${s.salePrice.toLocaleString("fr-FR")} GNF`,
          view: "sales", refId: s.id,
        });
      }
    }

    // Limites raisonnables : 8 hits par type, 24 au total
    const counts = new Map<string, number>();
    const limited = hits.filter((h) => {
      const c = counts.get(h.kind) ?? 0;
      if (c >= PER_KIND_LIMIT) return false;
      counts.set(h.kind, c + 1);
      return true;
    });
    return NextResponse.json({ hits: limited.slice(0, 24) });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ hits: [] });
  }
}
