// Applique les colonnes updatedAt/deletedAt avec backfill (non destructif)
"use strict";
const { PrismaClient } = require("@prisma/client");
const db = new PrismaClient({ datasourceUrl: process.env.NEON_DIRECT });

const TABLES = ["Account","Charge","Cost","Doc","Due","Incident","Invoice","Lease","Owner","Payment","Property","Sale","Tenant","Tx"];

async function main() {
  for (const t of TABLES) {
    await db.$executeRawUnsafe(`ALTER TABLE "${t}" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3)`);
    const hasCreatedAt = (await db.$queryRawUnsafe("SELECT column_name FROM information_schema.columns WHERE table_name='"+t+"' AND column_name='createdAt'"))[0];
    if (hasCreatedAt) await db.$executeRawUnsafe(`UPDATE "${t}" SET "updatedAt" = COALESCE("createdAt", NOW()) WHERE "updatedAt" IS NULL`);
    else await db.$executeRawUnsafe(`UPDATE "${t}" SET "updatedAt" = NOW() WHERE "updatedAt" IS NULL`);
    await db.$executeRawUnsafe(`ALTER TABLE "${t}" ALTER COLUMN "updatedAt" SET NOT NULL`);
    await db.$executeRawUnsafe(`ALTER TABLE "${t}" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3)`);
    console.log("✓", t);
  }
  await db.$disconnect();
}
main().catch((e) => { console.error(e.message.slice(0, 200)); process.exit(1); });
