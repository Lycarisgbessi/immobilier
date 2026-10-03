// Insère le compte SUPERADMIN de démonstration dans la base existante
// (sans re-seed : les données réelles sont préservées). Idempotent.
import { PrismaClient } from "@prisma/client";
import { randomBytes, scryptSync } from "crypto";
import { readFileSync } from "fs";

// Chargement manuel du .env (évite une dépendance dotenv)
const envFile = readFileSync(new URL("../.env", import.meta.url), "utf8");
for (const line of envFile.split("\n")) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.+)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
}

const db = new PrismaClient();

function hashPassword(plain: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(plain, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

async function main() {
  const agency = await db.agency.findFirst();
  if (!agency) throw new Error("Aucune agence — lancez d'abord l'application (seed).");

  const email = "superadmin@kagna.gn";
  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.role !== "SUPERADMIN") {
      await db.user.update({ where: { id: existing.id }, data: { role: "SUPERADMIN" } });
      console.log(`✓ ${email} promu SUPERADMIN`);
    } else {
      console.log(`✓ ${email} déjà SUPERADMIN`);
    }
    return;
  }
  await db.user.create({
    data: {
      agencyId: agency.id,
      name: "Directeur Général",
      email,
      role: "SUPERADMIN",
      password: hashPassword("demo2026"),
    },
  });
  console.log(`✓ SUPERADMIN créé : ${email} / demo2026`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
