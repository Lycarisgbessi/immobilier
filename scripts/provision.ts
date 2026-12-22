// Provisionnement initial — crée l'agence et le premier compte SUPERADMIN.
// Idempotent : réutilise l'agence existante ; ne crée l'admin que s'il manque.
//
// Usage :
//   bun scripts/provision.ts <email-admin> <mot-de-passe-fort> ["Nom de l'agence"]
// Exemple :
//   bun scripts/provision.ts direction@monagence.gn "Ch0isir-Un-Long-M0tDePasse!" "Immobilière Kagna & Associés"
//
// Charge le .env du projet (DATABASE_URL) sans dépendance externe.
import { PrismaClient } from "@prisma/client";
import { randomBytes, scryptSync } from "crypto";
import { readFileSync } from "fs";

const envFile = readFileSync(new URL("../.env", import.meta.url), "utf8");
for (const line of envFile.split("\n")) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*"?(.+?)"?\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
}

const db = new PrismaClient();

function hashPassword(plain: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(plain, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

async function main() {
  const [, , emailArg, passwordArg, nameArg] = process.argv;
  const email = String(emailArg ?? "").toLowerCase().trim();
  const password = String(passwordArg ?? "");
  const agencyName = nameArg?.trim() || "Immobilière Kagna & Associés";

  if (!email || !email.includes("@")) {
    console.error("✗ Email administrateur requis : bun scripts/provision.ts <email> <mdp> [agence]");
    process.exit(1);
  }
  if (password.length < 10) {
    console.error("✗ Mot de passe trop court — 10 caractères minimum (chiffres, symboles, longueur).");
    process.exit(1);
  }

  let agency = await db.agency.findFirst();
  if (!agency) {
    agency = await db.agency.create({
      data: {
        name: agencyName,
        monogram: agencyName.slice(0, 2).toUpperCase(),
        currency: "GNF",
        invoicePrefix: "FA",
        receiptPrefix: "QU",
      },
    });
    console.log("✓ Agence créée :", agency.name);
  } else {
    console.log("• Agence existante réutilisée :", agency.name);
  }

  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`• ${email} existe déjà (rôle ${existing.role}) — rien à faire.`);
    return;
  }
  await db.user.create({
    data: {
      agencyId: agency.id,
      name: "Direction",
      email,
      role: "SUPERADMIN",
      password: hashPassword(password),
    },
  });
  console.log(`✓ SUPERADMIN créé : ${email}`);
  console.log("→ Connectez-vous puis changez ce mot de passe dans Paramètres → Utilisateurs.");
  console.log("⚠ En production, positionnez DISABLE_DEMO_SEED=1 dans .env AVANT le premier démarrage.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
