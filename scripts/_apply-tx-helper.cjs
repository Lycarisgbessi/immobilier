// Script d'application ponctuel : remplace db.$transaction(async …) par le
// helper transaction(db, …) avec timeout maîtrisé. Supprimable après usage.
const fs = require("fs");
const files = [
  "src/app/api/accounts/route.ts",
  "src/app/api/charges/route.ts",
  "src/app/api/charges/[id]/route.ts",
  "src/app/api/costs/route.ts",
  "src/app/api/costs/[id]/route.ts",
  "src/app/api/incidents/[id]/route.ts",
  "src/app/api/installments/[id]/route.ts",
  "src/app/api/invoices/route.ts",
  "src/app/api/invoices/[id]/route.ts",
  "src/app/api/leases/route.ts",
  "src/app/api/leases/[id]/route.ts",
  "src/app/api/payments/route.ts",
  "src/app/api/properties/[id]/route.ts",
  "src/app/api/sales/route.ts",
  "src/app/api/settings/route.ts",
];
for (const f of files) {
  let s = fs.readFileSync(f, "utf8");
  const before = s;
  s = s.replace(/db\.\$transaction\(async \(tx\) => \{/g, "transaction(db, async (tx) => {");
  s = s.replace(/db\.\$transaction\(\(tx\) =>/g, "transaction(db, (tx) =>");
  if (s === before) {
    console.log("AUCUN remplacement:", f);
    continue;
  }
  if (/from "@\/lib\/treasury"/.test(s)) {
    s = s.replace(
      /import \{([^}]*)\} from "@\/lib\/treasury";/,
      (m, inner) =>
        inner.includes("transaction")
          ? m
          : 'import { transaction, ' + inner.trim() + ' } from "@/lib/treasury";'
    );
  } else {
    s = s.replace(
      /(import \{ db \} from "@\/lib\/db";\n)/,
      '$1import { transaction } from "@/lib/treasury";\n'
    );
  }
  fs.writeFileSync(f, s);
  console.log("OK:", f);
}
