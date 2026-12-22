// Purge des données de test E2E offline (2026-12-22) :
//   - locataire « Locataire Offline Test »
//   - mouvement « Test offline — entrée caisse » (+ solde caisse restauré)
//   - encaissement test : quittance QU-2026-0183 + payment + Tx RENT + échéance repassée LATE
//   - compteur de numérotation rendu à sa valeur d'avant test
// Idempotent : tout ce qui n'existe pas est simplement ignoré.
const { PrismaClient } = require("@prisma/client");
const db = new PrismaClient();

async function main() {
  const agency = await db.agency.findFirst();
  if (!agency) throw new Error("Aucune agence");

  // 1. Locataire de test
  const t = await db.tenant.findFirst({ where: { name: "Locataire Offline Test" } });
  if (t) { await db.tenant.delete({ where: { id: t.id } }); console.log("tenant test supprimé"); }

  // 2. Mouvement de trésorerie de test (entrée caisse 1 000 000)
  const txTest = await db.tx.findFirst({ where: { label: "Test offline — entrée caisse" } });
  if (txTest) {
    if (txTest.accountId) {
      await db.account.update({ where: { id: txTest.accountId }, data: { balance: { decrement: txTest.amount } } });
    }
    await db.tx.delete({ where: { id: txTest.id } });
    console.log("tx test supprimée (solde restauré)");
  }

  // 3. Encaissement test (quittance QU-2026-0183 → payment → Tx RENT → due)
  const inv = await db.invoice.findFirst({ where: { number: "QU-2026-0183" } });
  if (inv) {
    const pay = inv.paymentId ? await db.payment.findUnique({ where: { id: inv.paymentId } }) : null;
    const rentTx = pay ? await db.tx.findFirst({ where: { refType: "RENT", refId: pay.id } }) : null;
    if (rentTx) {
      if (rentTx.accountId) {
        await db.account.update({ where: { id: rentTx.accountId }, data: { balance: { decrement: rentTx.amount } } });
      }
      await db.tx.delete({ where: { id: rentTx.id } });
    }
    if (pay) await db.payment.delete({ where: { id: pay.id } });
    await db.invoice.delete({ where: { id: inv.id } });
    if (pay?.dueId) {
      await db.due.update({ where: { id: pay.dueId }, data: { paidAmount: 0, status: "LATE" } });
    }
    console.log("encaissement test supprimé (échéance repassée LATE, solde restauré)");
  }

  // 4. Compteur de numérotation : -1 si notre quittance l'a consommé
  const stillThere = await db.invoice.findFirst({ where: { number: "QU-2026-0183" } });
  if (!stillThere && agency.invoiceCounter === 183) {
    await db.agency.update({ where: { id: agency.id }, data: { invoiceCounter: 182 } });
    console.log("compteur rendu à 182");
  }

  // État final
  const caisse = await db.account.findFirst({ where: { name: { contains: "Caisse" } } });
  console.log("état final :", { counter: (await db.agency.findFirst()).invoiceCounter, caisse: caisse?.balance });
}

main().finally(() => db.$disconnect());
