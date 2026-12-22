import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAgencyId, assertUnlocked, PeriodLockedError } from "@/lib/agency";
import { getSessionUser, isStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { parseFlexibleDate } from "@/lib/validate";
import { transaction, createTxWithBalance } from "@/lib/treasury";

type Params = { params: Promise<{ id: string }> };

const SEVERITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"];
const STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED", "CANCELLED"];

function lockedResponse(e: unknown): NextResponse | null {
  if (e instanceof PeriodLockedError) {
    return NextResponse.json(
      { error: e.message, code: "PERIOD_LOCKED", lockedUntil: e.lockedUntil.toISOString() },
      { status: 409 }
    );
  }
  return null;
}

/**
 * Met à jour une intervention :
 * - champs libres (title, description, severity, reportedAt, cost, propertyId, leaseId) ;
 * - statut (RESOLVED → resolvedAt, retour OPEN/IN_PROGRESS → resolvedAt annulé) ;
 * - {action:"convert"} : convertit l'intervention en charge du bien (Charge liée),
 *   statut passé à RESOLVED — verrouillage de période respecté.
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isStaff(user.role)) {
      return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
    }
    const { id } = await params;
    const agencyId = await getAgencyId();
    const incident = await db.incident.findFirst({ where: { id, agencyId } });
    if (!incident) return NextResponse.json({ error: "Intervention introuvable" }, { status: 404 });

    const body = await req.json();

    // — Conversion en charge du bien —
    if (body.action === "convert") {
      if (incident.chargeId) {
        return NextResponse.json({ error: "Intervention déjà convertie en charge" }, { status: 409 });
      }
      if (!incident.propertyId) {
        return NextResponse.json(
          { error: "Rattachez un bien à cette intervention avant de la convertir en charge." },
          { status: 409 }
        );
      }
      const amount = Number(body.amount ?? incident.cost);
      if (!Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json({ error: "Montant de la charge invalide" }, { status: 400 });
      }
      const date = parseFlexibleDate(body.date) ?? incident.resolvedAt ?? new Date();
      try {
        await assertUnlocked(date);
      } catch (e) {
        const lr = lockedResponse(e);
        if (lr) return lr;
        throw e;
      }
      const category = body.category ? String(body.category) : "MAINTENANCE";
      const paid = !!body.paid;
      const result = await transaction(db, async (tx) => {
        const charge = await tx.charge.create({
          data: {
            agencyId, propertyId: incident.propertyId!, category,
            label: incident.title.slice(0, 160), amount,
            date, status: paid ? "PAID" : "TO_PAY", paidBy: body.paidBy === "TENANT" ? "TENANT" : "OWNER",
            rebillable: !!body.rebillable,
            supplier: body.supplier ? String(body.supplier).slice(0, 160) : null,
            notes: `Issue de l'intervention « ${incident.title} »`,
          },
        });
        // Charge créée PAYÉE → sortie de trésorerie immédiate (refId charge),
        // sinon elle serait comptée comme dépense réelle sans jamais sortir de caisse.
        if (paid) {
          await createTxWithBalance(tx, {
            agencyId,
            propertyId: incident.propertyId,
            accountId: null,
            type: "OUT",
            category,
            label: incident.title.slice(0, 160),
            amount,
            currency: "GNF",
            date: date > new Date() ? new Date() : date,
            refType: "CHARGE",
            refId: charge.id,
          });
        }
        const updated = await tx.incident.update({
          where: { id: incident.id },
          data: { chargeId: charge.id, cost: amount, status: "RESOLVED", resolvedAt: new Date() },
        });
        return { charge, updated };
      });
      await writeAudit(db, {
        action: "CREATE",
        entity: "Charge",
        entityId: result.charge.id,
        label: result.charge.label,
        details: { fromIncident: incident.id, amount, status: result.charge.status, treasuryOut: paid },
      });
      return NextResponse.json({ chargeId: result.charge.id, status: result.updated.status });
    }

    const data: Record<string, unknown> = {};
    if (body.title !== undefined) {
      const title = String(body.title).trim();
      if (!title) return NextResponse.json({ error: "Intitulé requis" }, { status: 400 });
      data.title = title.slice(0, 160);
    }
    if (body.description !== undefined) {
      data.description = typeof body.description === "string" && body.description.trim()
        ? body.description.trim().slice(0, 2000) : null;
    }
    if (body.severity !== undefined) {
      if (!SEVERITIES.includes(body.severity)) {
        return NextResponse.json({ error: "Gravité invalide" }, { status: 400 });
      }
      data.severity = body.severity;
    }
    if (body.reportedAt !== undefined) {
      const d = parseFlexibleDate(body.reportedAt);
      if (!d) {
        return NextResponse.json({ error: "Date invalide" }, { status: 400 });
      }
      // Verrouillage de période : pas de ré-antidatage avant lockedUntil
      try {
        await assertUnlocked(d);
      } catch (e) {
        const lr = lockedResponse(e);
        if (lr) return lr;
        throw e;
      }
      data.reportedAt = d;
    }
    if (body.cost !== undefined) {
      if (body.cost === null || body.cost === "") {
        data.cost = null;
      } else {
        const c = Number(body.cost);
        if (!Number.isFinite(c) || c < 0) {
          return NextResponse.json({ error: "Coût invalide" }, { status: 400 });
        }
        data.cost = c;
      }
    }
    if (body.propertyId !== undefined) {
      if (body.propertyId) {
        const property = await db.property.findFirst({ where: { id: String(body.propertyId), agencyId } });
        if (!property) return NextResponse.json({ error: "Bien introuvable" }, { status: 404 });
        data.propertyId = body.propertyId;
      } else {
        data.propertyId = null;
      }
    }
    if (body.leaseId !== undefined) {
      if (body.leaseId) {
        const lease = await db.lease.findFirst({ where: { id: String(body.leaseId), agencyId } });
        if (!lease) return NextResponse.json({ error: "Bail introuvable" }, { status: 404 });
        data.leaseId = body.leaseId;
      } else {
        data.leaseId = null;
      }
    }
    if (body.status !== undefined) {
      if (!STATUSES.includes(body.status)) {
        return NextResponse.json({ error: "Statut invalide" }, { status: 400 });
      }
      data.status = body.status;
      if (body.status === "RESOLVED") data.resolvedAt = new Date();
      if (body.status === "OPEN" || body.status === "IN_PROGRESS") data.resolvedAt = null;
    }
    if (Object.keys(data).length === 0) return NextResponse.json({ ok: true });

    const updated = await db.incident.update({ where: { id: incident.id }, data });
    await writeAudit(db, {
      action: body.status !== undefined ? "STATUS" : "UPDATE",
      entity: "Incident",
      entityId: incident.id,
      label: incident.title,
      details: { fields: Object.keys(data), status: updated.status },
    });
    return NextResponse.json({ ok: true, status: updated.status, resolvedAt: updated.resolvedAt });
  } catch (e) {
    const lr = lockedResponse(e);
    if (lr) return lr;
    console.error(e);
    return NextResponse.json({ error: "Erreur de mise à jour de l'intervention" }, { status: 500 });
  }
}

/** Supprime une intervention (personnel uniquement). */
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Session requise" }, { status: 401 });
    if (!isStaff(user.role)) {
      return NextResponse.json({ error: "Action réservée au personnel" }, { status: 403 });
    }
    const { id } = await params;
    const agencyId = await getAgencyId();
    const incident = await db.incident.findFirst({ where: { id, agencyId } });
    if (!incident) return NextResponse.json({ error: "Intervention introuvable" }, { status: 404 });
    await db.incident.delete({ where: { id: incident.id } });
    await writeAudit(db, {
      action: "DELETE",
      entity: "Incident",
      entityId: incident.id,
      label: incident.title,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Erreur de suppression de l'intervention" }, { status: 500 });
  }
}
