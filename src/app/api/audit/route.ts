import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, getAgency } from "@/lib/agency";
import { getSessionUser, isAdmin, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { parseFlexibleDate } from "@/lib/validate";

/** Lecture du journal d'audit — réservée au personnel. Purge automatique par rétention. */
export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user || !isStaff(user.role)) {
      return NextResponse.json({ error: "Accès réservé au personnel" }, { status: 403 });
    }
    const agencyId = await getAgencyId();

    // Rétention : purge paresseuse des entrées plus vieilles que auditRetentionDays
    const agency = await db.agency.findUnique({ where: { id: agencyId } });
    const retention = agency?.auditRetentionDays ?? 365;
    if (retention > 0) {
      const cutoff = new Date(Date.now() - retention * 24 * 3600_000);
      await db.auditLog.deleteMany({ where: { agencyId, createdAt: { lt: cutoff } } });
    }

    const sp = req.nextUrl.searchParams;
    const action = sp.get("action");
    const entity = sp.get("entity");
    const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1);
    const pageSize = Math.min(200, Math.max(10, parseInt(sp.get("pageSize") ?? "60", 10) || 60));

    const where = {
      agencyId,
      ...(action ? { action } : {}),
      ...(entity ? { entity } : {}),
    };
    const [logs, total] = await Promise.all([
      db.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db.auditLog.count({ where }),
    ]);
    return NextResponse.json({
      logs: logs.map((l) => ({
        id: l.id,
        at: l.createdAt,
        userName: l.userName,
        action: l.action,
        entity: l.entity,
        entityId: l.entityId,
        label: l.label,
        details: l.details,
      })),
      total,
      page,
      pageSize,
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de chargement" }, { status: 500 });
  }
}

/** Purge manuelle du journal (ADMIN/SUPERADMIN) : {before?: ISO} — défaut : tout l'historique. */
export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user || !isAdmin(user.role)) {
      return NextResponse.json({ error: "Action réservée aux administrateurs" }, { status: 403 });
    }
    const agency = await getAgency();
    const body = await req.json().catch(() => ({}));
    // parseFlexibleDate : borne de purge interprétée en heure locale
    const before = parseFlexibleDate(body.before);
    if (body.before && !before) {
      return NextResponse.json({ error: "Date invalide" }, { status: 400 });
    }
    const deleted = await db.auditLog.deleteMany({
      where: { agencyId: agency.id, ...(before ? { createdAt: { lt: before } } : {}) },
    });
    await writeAudit(db, {
      action: "DELETE",
      entity: "AuditLog",
      label: `Purge du journal d'audit (${deleted.count} entrée(s))`,
      details: { deleted: deleted.count, before: before?.toISOString() ?? null },
    });
    return NextResponse.json({ deleted: deleted.count });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de purge" }, { status: 500 });
  }
}
