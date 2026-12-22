// ————— Build « Édition Bureau » — bundle Windows local-first —————
//   node scripts/build-desktop.cjs [version]
// Étapes :
//   1. Génère prisma/schema.desktop.prisma (provider sqlite, sans directUrl)
//   2. Génère le client Prisma SQLite
//   3. next build (standalone)
//   4. Assemble desktop-dist/ : serveur + public + static + CLI Prisma +
//      schéma + lanceur (le tout relatif à %APPDATA%\Domaine côté client)
// ⚠ À exécuter quand le serveur de développement est arrêté (le build
//   régénère le client Prisma et écrit dans .next).
"use strict";
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "desktop-dist");
const PRISMA = path.join(ROOT, "node_modules", "prisma", "build", "index.js");
const NEXT_BIN = fs.existsSync(path.join(ROOT, "node_modules", "next", "dist", "bin", "next"))
  ? path.join(ROOT, "node_modules", "next", "dist", "bin", "next")
  : path.join(ROOT, "node_modules", "next", "dist", "bin", "next.js");

const run = (cmd, opts = {}) => {
  console.log("› " + cmd);
  execSync(cmd, { stdio: "inherit", cwd: ROOT, ...opts });
};
const cp = (src, dest, opts) => {
  // dereference : Windows interdit les symlinks sans privilèges — on copie le contenu
  fs.cpSync(src, dest, { recursive: true, force: true, dereference: true, ...opts });
};

function main() {
  const versionArg = process.argv[2];
  const versionFile = path.join(ROOT, "src", "lib", "app-version.ts");
  if (versionArg) {
    const s = fs.readFileSync(versionFile, "utf8");
    fs.writeFileSync(versionFile, s.replace(/APP_VERSION = "[^"]+"/, `APP_VERSION = "${versionArg}"`));
    console.log(`Version appliquée : ${versionArg}`);
  }
  const version = (fs.readFileSync(versionFile, "utf8").match(/APP_VERSION = "([^"]+)"/) || [])[1] || "0.0.0";

  // 1. Schéma SQLite (le schéma est nativement compatible : Float/String/JSON-string)
  const schema = fs.readFileSync(path.join(ROOT, "prisma", "schema.prisma"), "utf8");
  if (!/provider\s*=\s*"postgresql"/.test(schema)) throw new Error("Le schéma source doit être en postgresql");
  const desktopSchema = schema
    .replace(/provider\s*=\s*"postgresql"/, 'provider = "sqlite"')
    .replace(/^\s*directUrl\s*=\s*env\("DIRECT_URL"\)\s*\n/m, "");
  fs.mkdirSync(path.join(ROOT, "prisma"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "prisma", "schema.desktop.prisma"), desktopSchema);
  console.log("Schéma SQLite généré.");

  // 2. Client Prisma SQLite
  run(`node "${PRISMA}" generate --schema "${path.join(ROOT, "prisma", "schema.desktop.prisma")}"`);

  // 3. Build Next (standalone)
  run(`node "${NEXT_BIN}" build`);
  if (!fs.existsSync(path.join(ROOT, ".next", "standalone", "server.js"))) {
    throw new Error("Build standalone manquant (server.js introuvable)");
  }

  // 4. Assemblage du bundle
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });
  cp(path.join(ROOT, ".next", "standalone"), path.join(DIST, "next-service-dist"));
  cp(path.join(ROOT, "public"), path.join(DIST, "next-service-dist", "public"));
  cp(path.join(ROOT, ".next", "static"), path.join(DIST, "next-service-dist", ".next", "static"));
  cp(path.join(ROOT, "node_modules", "prisma"), path.join(DIST, "node_modules", "prisma"));
  cp(path.join(ROOT, "node_modules", "@prisma"), path.join(DIST, "node_modules", "@prisma"));
  cp(path.join(ROOT, "prisma", "schema.desktop.prisma"), path.join(DIST, "prisma", "schema.desktop.prisma"));
  cp(path.join(ROOT, "desktop", "prestart.cjs"), path.join(DIST, "prestart.cjs"));
  cp(path.join(ROOT, "desktop", "launcher.bat"), path.join(DIST, "launcher.bat"));
  const updateServerTxt = path.join(DIST, "update-server.txt");
  if (!fs.existsSync(updateServerTxt)) {
    fs.writeFileSync(updateServerTxt, "https://updates.exemple.gn\n");
  }
  // Clé publique Ed25519 de l'éditeur (licence) — générée par la console éditeur
  const vendorPubKey = path.join(ROOT, "vendor-console", "keys", "activation_public_key.txt");
  const clientPubKey = path.join(DIST, "license-public-key.txt");
  if (fs.existsSync(vendorPubKey)) {
    fs.copyFileSync(vendorPubKey, clientPubKey);
    console.log("Clé publique de licence embarquée dans le bundle.");
  } else {
    console.log("⚠ vendor-console/keys/activation_public_key.txt absent — licences désactivées dans ce bundle.");
  }
  fs.writeFileSync(path.join(DIST, "VERSION"), version + "\n");

  console.log(`\n✓ Bundle Bureau assemblé : desktop-dist/ (version ${version})`);
  console.log("  Publiez-le ensuite : node scripts/publish-update.cjs \"notes de la version\"");
}

main();
