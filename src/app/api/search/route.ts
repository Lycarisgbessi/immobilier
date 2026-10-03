import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId } from "@/lib/agency";

export interface SearchHit {
  kind: "property" | "tenant" | "invoice" | "lease" | "due";
  id: string;
  title: string;
  subtitle?: string | null;
  view: string;
  refId?: string;
}

export async function GET(req: NextRequest) {
  try {
    const agencyId = await getAgencyId();
    const q = (req.nextUrl.searchParams.get("q") ?? "").trim().toLowerCase();
    if (q.length < 2) return NextResponse.json({ hits: [] as SearchHit[] });

    const [properties, tenants, invoices, leases] = await Promise.all([
      db.property.findMany({ where: { agencyId } }),
      db.tenant.findMany({ where: { agencyId } }),
      db.invoice.findMany({ where: { agencyId }, orderBy: { date: "desc" }, take: 200 }),
      db.lease.findMany({
        where: { agencyId },
        include: { tenant: { select: { name: true } }, property: { select: { name: true } } },
      }),
    ]);

    const hits: SearchHit[] = [];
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
    for (const t of tenants) {
      if (t.name.toLowerCase().includes(q) || (t.phone ?? "").includes(q)) {
        hits.push({
          kind: "tenant", id: t.id, title: t.name, subtitle: "Locataire",
          view: "tenants", refId: t.id,
        });
      }
    }
    for (const inv of invoices) {
      if (inv.number.toLowerCase().includes(q) || (inv.clientName ?? "").toLowerCase().includes(q)) {
        hits.push({
          kind: "invoice", id: inv.id, title: inv.number,
          subtitle: `${inv.clientName ?? ""} · ${inv.total.toLocaleString("fr-FR")} GNF`,
          view: "invoices", refId: inv.id,
        });
      }
    }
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
    return NextResponse.json({ hits: hits.slice(0, 12) });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ hits: [] });
  }
}
