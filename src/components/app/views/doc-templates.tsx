"use client";

// ————— Documents imprimables partagés : contrat de bail, lettre de relance —————
// Réutilise le pattern d'impression des factures (invoices.tsx) : DialogContent
// neutralisé en impression via utilities print:*, zone .print-area A4 blanche,
// @page A4 géré dans globals.css (media print).

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/client";
import type { Agency, LeaseItem, DueItem } from "@/lib/types";
import { daysBetween, fmtDateLong, fmtMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Printer } from "lucide-react";
import { cn } from "@/lib/utils";

const CHAMPAGNE = "#b08d57";

/** Ville pour la mention « Fait à … » — déduite de l'adresse de l'agence. */
function agencyCity(agency?: Agency | null): string {
  const tail = agency?.address?.split("—").pop()?.trim() ?? "";
  return tail.split(",")[0]?.trim() || "Conakry";
}

/* ————————————————————— Coquille commune ————————————————————— */

export function PrintDocDialog({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        className="max-h-[92vh] overflow-y-auto p-0 sm:max-w-[820px] print:static! print:max-h-none! print:translate-x-0! print:translate-y-0! print:transform-none! print:overflow-visible! print:border-0! print:bg-transparent! print:p-0! print:shadow-none!"
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function PrintDocActions({ onClose }: { onClose: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-4 sm:px-6">
      <Button variant="ghost" size="sm" onClick={onClose}>
        Fermer
      </Button>
      <Button size="sm" variant="outline" onClick={() => window.print()}>
        <Printer className="size-4" /> Imprimer / Enregistrer en PDF
      </Button>
    </div>
  );
}

/* ————————————————————— Éléments de mise en page ————————————————————— */

/** En-tête agence + titre du document (monogramme carré champagne). */
export function DocLetterhead({
  agency,
  docTitle,
  subtitle,
}: {
  agency?: Agency | null;
  docTitle: string;
  subtitle?: string;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-6 border-b-2 pb-6" style={{ borderColor: CHAMPAGNE }}>
      <div className="flex min-w-[220px] items-start gap-3">
        <div
          className="flex size-12 shrink-0 items-center justify-center rounded-[8px] font-display text-[19px] font-semibold text-white"
          style={{ backgroundColor: CHAMPAGNE }}
          aria-hidden
        >
          {agency?.monogram ?? "D"}
        </div>
        <div>
          <p className="font-display text-[21px] font-medium leading-tight">{agency?.name ?? "Agence"}</p>
          {agency?.address && <p className="mt-0.5 text-[12px] leading-snug text-neutral-500">{agency.address}</p>}
          <p className="text-[12px] leading-snug text-neutral-500">
            {[agency?.phone, agency?.email].filter(Boolean).join(" · ")}
          </p>
        </div>
      </div>
      <div className="ml-auto text-right">
        <p className="font-display text-[25px] font-medium leading-none tracking-wide">{docTitle}</p>
        {subtitle && <p className="mt-2 text-[12px] text-neutral-500">{subtitle}</p>}
      </div>
    </div>
  );
}

/** Deux zones de signature vides côte à côte. */
export function SignatureBlock({
  leftLabel,
  rightLabel,
}: {
  leftLabel: string;
  rightLabel: string;
}) {
  return (
    <div className="mt-10 grid grid-cols-2 gap-10">
      {[leftLabel, rightLabel].map((lbl, i) => (
        <div key={i}>
          <p className="text-[12px] font-medium text-neutral-600">{lbl}</p>
          <div className="mt-12 border-t border-neutral-300 pt-1.5">
            <p className="text-[10.5px] text-neutral-400">Nom et signature</p>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Pied de page : mentions légales de l'agence. */
function DocFooter({ agency }: { agency?: Agency | null }) {
  return (
    <div className="mt-9 border-t border-neutral-200 pt-3 text-center text-[10.5px] leading-relaxed text-neutral-400">
      {agency?.legalMentions || "Document généré par Domaine — gestion immobilière."}
      {agency?.name ? ` · ${agency.name}` : ""}
      {agency?.phone ? ` · ${agency.phone}` : ""}
    </div>
  );
}

/** Petites étiquettes de section du document. */
function DocSection({
  title,
  children,
  className,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("mt-6", className)}>
      <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-neutral-400">{title}</p>
      <div className="mt-2 text-[13px] leading-relaxed">{children}</div>
    </section>
  );
}

function useAgency(enabled: boolean) {
  return useQuery({
    queryKey: ["bootstrap"],
    queryFn: () => apiGet<{ agency: Agency }>("/api/bootstrap"),
    enabled,
  });
}

/* ————————————————————— Contrat de bail imprimable ————————————————————— */

export interface LeasePrintData {
  lease: LeaseItem & { tenantPhone?: string | null };
  /** Nom du propriétaire du bien, si connu (sinon l'agence est mentionnée). */
  ownerName?: string | null;
  /** Pièce d'identité du locataire, si connue. */
  tenantIdNumber?: string | null;
}

export function LeasePrintDialog({
  open,
  data,
  onClose,
}: {
  open: boolean;
  data: LeasePrintData | null;
  onClose: () => void;
}) {
  const { data: bootstrap } = useAgency(open);
  const agency = bootstrap?.agency;
  const l = data?.lease;
  const today = fmtDateLong(new Date());
  const city = agencyCity(agency);
  const reference = l ? `BAIL-${l.id.slice(-8).toUpperCase()}` : "";

  return (
    <PrintDocDialog open={open} onClose={onClose} title="Contrat de bail">
      {l && (
        <>
          <div className="p-4 sm:p-6">
            <div className="print-area mx-auto w-full max-w-[210mm] bg-white px-6 py-8 text-neutral-900 shadow-sm sm:px-10 sm:py-10">
              <DocLetterhead agency={agency} docTitle="CONTRAT DE BAIL" subtitle={`Référence ${reference}`} />

              {/* Références du bail */}
              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-[8px] border border-neutral-200 p-3.5">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-neutral-400">Bien loué</p>
                  <p className="mt-1 text-[13.5px] font-medium">{l.propertyName}</p>
                </div>
                <div className="rounded-[8px] border border-neutral-200 p-3.5">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-neutral-400">Propriétaire (bailleur)</p>
                  <p className="mt-1 text-[13.5px] font-medium">{data?.ownerName || agency?.name || "L'agence"}</p>
                  {data?.ownerName && <p className="mt-0.5 text-[11.5px] text-neutral-500">Géré par {agency?.name ?? "l'agence"}</p>}
                </div>
                <div className="rounded-[8px] border border-neutral-200 p-3.5">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-neutral-400">Référence du bail</p>
                  <p className="tnum mt-1 text-[13.5px] font-medium">{reference}</p>
                </div>
              </div>

              {/* Parties */}
              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-[8px] border border-neutral-200 p-4">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-neutral-400">Le bailleur</p>
                  <p className="mt-1.5 text-[14.5px] font-medium">{data?.ownerName || agency?.name || "L'agence"}</p>
                  {agency?.address && <p className="mt-0.5 text-[12px] leading-snug text-neutral-500">{agency.address}</p>}
                </div>
                <div className="rounded-[8px] border border-neutral-200 p-4">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-neutral-400">Le locataire</p>
                  <p className="mt-1.5 text-[14.5px] font-medium">{l.tenantName}</p>
                  <p className="mt-0.5 text-[12px] leading-snug text-neutral-500">
                    {[l.tenantPhone, data?.tenantIdNumber ? `Pièce d'identité : ${data.tenantIdNumber}` : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </div>

              {/* Clauses */}
              <DocSection title="Durée du bail">
                <p>
                  Le présent bail est conclu du <span className="font-medium">{fmtDateLong(l.startDate)}</span> au{" "}
                  <span className="font-medium">{fmtDateLong(l.endDate)}</span>, soit une durée de{" "}
                  <span className="font-medium">{durationLabel(l.startDate, l.endDate)}</span>.
                </p>
              </DocSection>

              <DocSection title="Renouvellement">
                <p>
                  {l.renewal === "TACIT"
                    ? "Renouvellement tacite : à l'échéance, le bail se poursuit aux mêmes conditions sauf congé donné par l'une des parties dans les délais impartis."
                    : "Bail ferme : le contrat prend fin à l'échéance convenue, sans reconduction automatique."}
                </p>
              </DocSection>

              <DocSection title="Loyer et charges">
                <table className="w-full border-collapse text-[13px]">
                  <tbody>
                    <tr className="border-b border-neutral-100">
                      <td className="py-2 pr-2 text-neutral-500">Loyer</td>
                      <td className="tnum py-2 text-right font-medium">
                        {fmtMoney(l.rentAmount, l.currency)}{" "}
                        <span className="font-normal text-neutral-400">par {frequencyUnit(l.frequency)}</span>
                      </td>
                    </tr>
                    <tr className="border-b border-neutral-100">
                      <td className="py-2 pr-2 text-neutral-500">Charges locatives</td>
                      <td className="tnum py-2 text-right font-medium">
                        {l.chargesAmount > 0 ? (
                          <>
                            {fmtMoney(l.chargesAmount, l.currency)}{" "}
                            <span className="font-normal text-neutral-400">
                              {l.chargesIncluded ? "(incluses dans le loyer)" : "(réglables en sus)"}
                            </span>
                          </>
                        ) : (
                          <span className="font-normal text-neutral-400">néant</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 pr-2 text-neutral-500">Périodicité et échéance</td>
                      <td className="py-2 text-right font-medium">
                        Paiement {frequencyAdverb(l.frequency)}, à terme échu le {l.dueDay} du mois
                      </td>
                    </tr>
                  </tbody>
                </table>
              </DocSection>

              <DocSection title="Dépôt de garantie et avance">
                <p>
                  Dépôt de garantie :{" "}
                  {l.deposit > 0 ? (
                    <span className="tnum font-medium">{fmtMoney(l.deposit, l.currency)}</span>
                  ) : (
                    <span className="text-neutral-400">néant</span>
                  )}
                  {" — "}Avance sur loyers :{" "}
                  {l.advance > 0 ? (
                    <span className="tnum font-medium">{fmtMoney(l.advance, l.currency)}</span>
                  ) : (
                    <span className="text-neutral-400">néant</span>
                  )}
                  .
                </p>
              </DocSection>

              {l.clauses && (
                <DocSection title="Clauses particulières">
                  <p className="whitespace-pre-line">{l.clauses}</p>
                </DocSection>
              )}

              {/* Signatures */}
              <p className="mt-8 text-[13px]">
                Fait à {city}, le {today}.
              </p>
              <SignatureBlock leftLabel="Le bailleur" rightLabel="Le locataire" />
              <DocFooter agency={agency} />
            </div>
          </div>
          <PrintDocActions onClose={onClose} />
        </>
      )}
    </PrintDocDialog>
  );
}

function durationLabel(start: string, end: string): string {
  const s = new Date(start);
  const e = new Date(end);
  if (isNaN(s.getTime()) || isNaN(e.getTime())) return "—";
  const months = Math.max(
    1,
    Math.round((e.getFullYear() - s.getFullYear()) * 12 + (e.getMonth() - s.getMonth()))
  );
  return months === 1 ? "1 mois" : `${months} mois`;
}

function frequencyUnit(frequency: string): string {
  return frequency === "YEARLY" ? "an" : frequency === "QUARTERLY" ? "trimestre" : "mois";
}

function frequencyAdverb(frequency: string): string {
  return frequency === "YEARLY" ? "annuel" : frequency === "QUARTERLY" ? "trimestriel" : "mensuel";
}

/* ————————————————————— Lettre de relance imprimable ————————————————————— */

/** Ligne du tableau de relance : échéance impayée (reste > 0). */
export type ReminderDue = Pick<DueItem, "id" | "dueDate" | "amount" | "paidAmount" | "status">;

export function ReminderPrintDialog({
  open,
  onClose,
  tenantName,
  propertyName,
  dues,
}: {
  open: boolean;
  onClose: () => void;
  tenantName: string;
  propertyName?: string | null;
  /** Échéances impayées du bail (reste dû > 0), triées par date croissante. */
  dues: ReminderDue[];
}) {
  const { data: bootstrap } = useAgency(open);
  const agency = bootstrap?.agency;
  const city = agencyCity(agency);
  const today = new Date();
  const total = dues.reduce((s, d) => s + Math.max(0, d.amount - d.paidAmount), 0);

  return (
    <PrintDocDialog open={open} onClose={onClose} title="Lettre de relance de loyer">
      <>
        <div className="p-4 sm:p-6">
          <div className="print-area mx-auto w-full max-w-[210mm] bg-white px-6 py-8 text-neutral-900 shadow-sm sm:px-10 sm:py-10">
            <DocLetterhead agency={agency} docTitle="RELANCE DE LOYER" subtitle={`${city}, le ${fmtDateLong(today)}`} />

            {/* Destinataire */}
            <div className="mt-6 rounded-[8px] border border-neutral-200 p-4">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-neutral-400">Destinataire</p>
              <p className="mt-1 text-[14.5px] font-medium">{tenantName}</p>
              {propertyName && <p className="mt-0.5 text-[12px] text-neutral-500">Bien concerné : {propertyName}</p>}
            </div>

            <p className="mt-6 text-[13px] leading-relaxed">
              Madame, Monsieur,
            </p>
            <p className="mt-3 text-[13px] leading-relaxed">
              {dues.length > 1
                ? "Nous vous rappelons que les échéances de loyer figurant dans le tableau ci-dessous demeurent impayées à ce jour"
                : "Nous vous rappelons que l'échéance de loyer figurant dans le tableau ci-dessous demeure impayée à ce jour"}
              , pour un solde total de <span className="tnum font-medium">{fmtMoney(total)}</span>.
            </p>

            {/* Tableau des échéances impayées */}
            <table className="mt-6 w-full border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-neutral-300 text-left text-[10.5px] uppercase tracking-[0.1em] text-neutral-400">
                  <th className="py-2 pr-2 font-semibold">Échéance</th>
                  <th className="py-2 px-2 text-right font-semibold">Montant</th>
                  <th className="hidden py-2 px-2 text-right font-semibold sm:table-cell">Encaissé</th>
                  <th className="py-2 px-2 text-right font-semibold">Reste</th>
                  <th className="py-2 pl-2 text-right font-semibold">Jours de retard</th>
                </tr>
              </thead>
              <tbody>
                {dues.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-4 text-center text-neutral-400">
                      Aucune échéance impayée
                    </td>
                  </tr>
                ) : (
                  dues.map((d) => {
                    const reste = Math.max(0, d.amount - d.paidAmount);
                    const lateDays = daysBetween(new Date(d.dueDate), today);
                    return (
                      <tr key={d.id} className="border-b border-neutral-100">
                        <td className="tnum py-2.5 pr-2">{fmtDateLong(d.dueDate)}</td>
                        <td className="tnum py-2.5 px-2 text-right text-neutral-600">{fmtMoney(d.amount)}</td>
                        <td className="tnum hidden py-2.5 px-2 text-right text-neutral-600 sm:table-cell">
                          {fmtMoney(d.paidAmount)}
                        </td>
                        <td className="tnum py-2.5 px-2 text-right font-medium">{fmtMoney(reste)}</td>
                        <td className="tnum py-2.5 pl-2 text-right text-neutral-600">
                          {lateDays > 0 ? `${lateDays} j` : "—"}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>

            {/* Total à régler */}
            <div className="mt-5 flex justify-end">
              <div
                className="flex w-full max-w-[300px] items-center justify-between border-y-2 px-2.5 py-2.5 font-semibold"
                style={{ borderColor: CHAMPAGNE }}
              >
                <span className="text-[12px] uppercase tracking-[0.1em]">Total à régler</span>
                <span className="tnum text-[16px]">{fmtMoney(total)}</span>
              </div>
            </div>

            <p className="mt-6 text-[13px] leading-relaxed">
              Sauf règlement ou prise de contact avec nos services sous huit jours à compter de la présente,
              nous nous verrions contraints d&apos;engager les démarches prévues au contrat de bail afin de
              préserver les droits du bailleur, démarches que nous souhaitons néanmoins éviter.
            </p>
            <p className="mt-3 text-[13px] leading-relaxed">
              Notre agence reste à votre entière disposition pour convenir d&apos;un échéancier de règlement ou
              vous transmettre les coordonnées permettant le paiement des sommes dues. Dans cette attente, nous
              vous prions d&apos;agréer, Madame, Monsieur, l&apos;expression de nos salutations distinguées.
            </p>

            <SignatureBlock leftLabel="Pour l'agence" rightLabel="Le locataire" />
            <DocFooter agency={agency} />
          </div>
        </div>
        <PrintDocActions onClose={onClose} />
      </>
    </PrintDocDialog>
  );
}
