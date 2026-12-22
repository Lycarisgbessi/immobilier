// Ajoute updatedAt + deletedAt (tombstone) aux tables de synchronisation.
"use strict";
const fs = require("fs");
const MODELS = [
  "Property", "Owner", "Tenant", "Lease", "Due", "Payment", "Invoice",
  "Sale", "Charge", "Cost", "Doc", "Tx", "Account", "Incident",
];
let s = fs.readFileSync("prisma/schema.prisma", "utf8");
let added = 0;
for (const m of MODELS) {
  const start = s.indexOf(`model ${m} {`);
  if (start === -1) { console.log("modèle introuvable:", m); continue; }
  const end = s.indexOf("\n}", start);
  const block = s.slice(start, end);
  if (/deletedAt/.test(block)) continue;
  const add = (/updatedAt/.test(block) ? "" : "  updatedAt   DateTime @updatedAt\n") + "  deletedAt   DateTime?\n";
  s = s.slice(0, end) + add + s.slice(end);
  added++;
}
fs.writeFileSync("prisma/schema.prisma", s);
console.log("champs ajoutés à", added, "modèles");
