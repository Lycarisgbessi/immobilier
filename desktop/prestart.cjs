// ————— Pré-démarrage de l'application « Domaine » (édition Bureau) —————
// Exécuté par launcher.bat AVANT chaque démarrage du serveur :
//   1. Applique une mise à jour en attente (vérifie le SHA-256, remplace les
//      fichiers de l'application, archive l'ancien bundle) ;
//   2. Synchronise le schéma de la base SQLite locale (prisma db push —
//      idempotent : ne touche JAMAIS aux données).
// Les données vivent dans %APPDATA%\Domaine\data — jamais remplacées.
"use strict";
const { execSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ROOT = process.env.DOMAINE_ROOT || __dirname;
const UPDATES_DIR = process.env.UPDATES_DIR || path.join(process.env.APPDATA || "", "Domaine", "updates");
const PRISMA_SCHEMA = path.join(ROOT, "prisma", "schema.desktop.prisma");
const LOG = path.join(UPDATES_DIR, "prestart.log");

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try { fs.mkdirSync(UPDATES_DIR, { recursive: true }); fs.appendFileSync(LOG, line + "\n"); } catch {}
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function cmpVersions(a, b) {
  const pa = String(a || "").split(".").map((x) => parseInt(x, 10) || 0);
  const pb = String(b || "").split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function applyPendingUpdate() {
  const pendingPath = path.join(UPDATES_DIR, "pending.json");
  const zipPath = path.join(UPDATES_DIR, "pending.zip");
  if (!fs.existsSync(pendingPath)) return;
  let pending;
  try { pending = JSON.parse(fs.readFileSync(pendingPath, "utf8")); }
  catch { log("pending.json illisible — ignoré"); return; }
  if (!fs.existsSync(zipPath)) { log("bundle manquant — pending ignoré"); return; }

  const actual = sha256(zipPath);
  if (pending.sha256 && actual.toLowerCase() !== String(pending.sha256).toLowerCase()) {
    log(`SHA-256 invalide (attendu ${pending.sha256}, obtenu ${actual}) — mise à jour rejetée`);
    fs.rmSync(zipPath, { force: true });
    fs.rmSync(pendingPath, { force: true });
    return;
  }

  log(`Application de la mise à jour ${pending.version}…`);
  const archiveDir = path.join(UPDATES_DIR, "archive");
  fs.mkdirSync(archiveDir, { recursive: true });
  execSync(
    `powershell -NoProfile -Command "Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${ROOT}' -Force"`,
    { stdio: "pipe" }
  );
  try {
    const archivedTo = path.join(archiveDir, `domaine-${pending.version}.zip`);
    fs.renameSync(zipPath, archivedTo);
    // Meta d'archive : permet le ROLLBACK vers cette version via l'application
    fs.writeFileSync(
      archivedTo.replace(/\.zip$/, ".meta.json"),
      JSON.stringify({ version: pending.version, sha256: pending.sha256 || actual, archivedAt: new Date().toISOString() }, null, 1)
    );
  } catch { try { fs.rmSync(zipPath, { force: true }); } catch {} }
  fs.rmSync(pendingPath, { force: true });
  log(`Mise à jour ${pending.version} appliquée.`);
}

function provisionIfEmpty() {
  // Premier démarrage client : crée l'agence + le compte SUPERADMIN si
  // DOMAINE_ADMIN_EMAIL / DOMAINE_ADMIN_PASSWORD sont fournis par
  // l'installateur (install.bat) et que la base ne contient aucune agence.
  const prismaCli = path.join(ROOT, "node_modules", "prisma", "build", "index.js");
  if (!fs.existsSync(prismaCli) || !fs.existsSync(PRISMA_SCHEMA)) return;
  const check = execSync(
    `node -e "const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();db.agency.count().then(n=>{console.log(n);return db.$disconnect();}).catch(e=>{console.error(e.message);process.exit(1);})"`,
    { cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" }
  ).trim();
  if (check !== "0") return;
  const email = process.env.DOMAINE_ADMIN_EMAIL;
  const password = process.env.DOMAINE_ADMIN_PASSWORD;
  if (!email || !password) {
    log("Base vide — renseignez DOMAINE_ADMIN_EMAIL/DOMAINE_ADMIN_PASSWORD pour provisionner la première agence.");
    return;
  }
  log("Base vide : provisionnement de l'agence + SUPERADMIN…");
  const script = `
    const {PrismaClient}=require('@prisma/client');
    const {randomBytes,scryptSync}=require('crypto');
    const db=new PrismaClient();
    const hash=(p)=>{const s=randomBytes(16).toString('hex');return s+':'+scryptSync(p,s,64).toString('hex');};
    (async()=>{
      const agency=await db.agency.create({data:{name:${JSON.stringify(process.env.DOMAINE_AGENCY_NAME || "Mon agence")},monogram:(process.env.DOMAINE_AGENCY_NAME||"MA").slice(0,2).toUpperCase(),currency:"GNF"}});
      await db.user.create({data:{agencyId:agency.id,name:"Direction",email:${JSON.stringify(email)},role:"SUPERADMIN",password:hash(${JSON.stringify(password)})}});
      console.log("done");
      await db.$disconnect();
    })().catch(e=>{console.error(e.message);process.exit(1);});
  `;
  const runnerPath = path.join(ROOT, "provision-runner.cjs");
  fs.writeFileSync(runnerPath, script);
  execSync(`node "${runnerPath}"`, {
    cwd: ROOT, env: process.env, stdio: "pipe",
  });
  fs.rmSync(runnerPath, { force: true });
  log(`Agence + SUPERADMIN (${email}) créés.`);
}

function syncDatabaseSchema() {
  const prismaCli = path.join(ROOT, "node_modules", "prisma", "build", "index.js");
  if (!fs.existsSync(prismaCli) || !fs.existsSync(PRISMA_SCHEMA)) {
    log("Prisma CLI ou schéma absent — synchronisation du schéma ignorée.");
    return;
  }
  // Schéma FORWARD-ONLY : en cas de ROLLBACK vers une version antérieure, on ne
  // rejoue PAS le schéma (le db push d'un schéma plus ancien détruirait des
  // colonnes ajoutées par la version récente → perte de données). Un client
  // plus ancien fonctionne sur un schéma plus récent (colonnes additives).
  const bundleVersion = (() => {
    try { return fs.readFileSync(path.join(ROOT, "VERSION"), "utf8").trim(); } catch { return ""; }
  })();
  const dbFile = (process.env.DATABASE_URL || "").replace(/^file:/i, "").replace(/\?.*$/, "");
  const markerPath = dbFile ? path.join(path.dirname(dbFile), "schema.version") : null;
  let appliedMarker = "";
  try { appliedMarker = markerPath ? fs.readFileSync(markerPath, "utf8").trim() : ""; } catch {}
  if (markerPath && appliedMarker && cmpVersions(bundleVersion, appliedMarker) < 0) {
    log(`Rollback détecté (bundle ${bundleVersion} < schéma appliqué ${appliedMarker}) — schéma conservé, db push ignoré.`);
    return;
  }
  log("Synchronisation du schéma SQLite…");
  execSync(`node "${prismaCli}" db push --schema "${PRISMA_SCHEMA}" --skip-generate`, {
    cwd: ROOT,
    env: process.env,
    stdio: "pipe",
  });
  if (markerPath && bundleVersion) {
    try { fs.mkdirSync(path.dirname(markerPath), { recursive: true }); fs.writeFileSync(markerPath, bundleVersion); } catch {}
  }
  log("Schéma synchronisé.");
}

try {
  fs.mkdirSync(UPDATES_DIR, { recursive: true });
  applyPendingUpdate();
  syncDatabaseSchema();
  provisionIfEmpty();
} catch (e) {
  log("ERREUR prestart : " + (e && e.message ? e.message : String(e)));
  process.exitCode = 1;
}
