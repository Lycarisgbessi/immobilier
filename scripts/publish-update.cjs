// ————— Publication d'une mise à jour vers VOTRE serveur —————
//   node scripts/publish-update.cjs "Notes de la version" [https://updates.mondomaine.gn]
// Produit :
//   updates-feed/bundles/domaine-<version>.zip   ← à téléverser sur votre hébergement
//   updates-feed/manifest.json                    ← à téléverser à la racine
// Le client vérifie https://<votre-domaine>/manifest.json (UPDATE_SERVER_URL),
// télécharge le bundle, vérifie le SHA-256 et applique au redémarrage.
"use strict";
const { execSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "desktop-dist");
const FEED = path.join(ROOT, "updates-feed");

function main() {
  const notes = process.argv[2] || "";
  const baseUrl = (process.argv[3] || process.env.UPDATE_FEED_URL || "https://updates.exemple.gn").replace(/\/$/, "");
  if (!fs.existsSync(path.join(DIST, "next-service-dist", "server.js"))) {
    console.error("✗ desktop-dist/ absent — lancez d'abord : node scripts/build-desktop.cjs <version>");
    process.exit(1);
  }
  const version = fs.readFileSync(path.join(DIST, "VERSION"), "utf8").trim();

  fs.mkdirSync(path.join(FEED, "bundles"), { recursive: true });
  const zipName = `domaine-${version}.zip`;
  const zipPath = path.join(FEED, "bundles", zipName);
  fs.rmSync(zipPath, { force: true });
  console.log("Compression du bundle…");
  execSync(
    `powershell -NoProfile -Command "Compress-Archive -Path '${DIST}\\*' -DestinationPath '${zipPath}' -Force"`,
    { stdio: "inherit" }
  );
  const sha256 = crypto.createHash("sha256").update(fs.readFileSync(zipPath)).digest("hex");
  const sizeMb = (fs.statSync(zipPath).size / 1048576).toFixed(1);

  const feed = {
    version,
    url: `${baseUrl}/bundles/${zipName}`,
    sha256,
    notes,
    date: new Date().toISOString(),
  };
  const manifestPath = path.join(FEED, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(feed, null, 2) + "\n");

  // — Signature Ed25519 du manifest (clé de l'éditeur, même paire que les licences) —
  const privPath = path.join(ROOT, "vendor-console", "keys", "activation_private.pem");
  if (fs.existsSync(privPath)) {
    const { sign } = require("crypto");
    const priv = crypto.createPrivateKey(fs.readFileSync(privPath, "utf8"));
    const sig = sign(null, fs.readFileSync(manifestPath), priv).toString("base64");
    fs.writeFileSync(path.join(FEED, "manifest.sig"), sig + "\n");
    console.log("✓ Manifest signé (Ed25519) → updates-feed/manifest.sig");
  } else {
    console.log("⚠ Clé privée éditeur absente — manifest NON signé (les clients Bureau le refuseront).");
  }

  console.log(`\n✓ Bundle publié localement :`);
  console.log(`   ${zipPath}  (${sizeMb} Mo)`);
  console.log(`   sha256: ${sha256}`);
  console.log(`\nÀ téléverser sur votre hébergement ${baseUrl} :`);
  console.log(`   updates-feed/manifest.json       →  ${baseUrl}/manifest.json`);
  console.log(`   updates-feed/bundles/${zipName}  →  ${baseUrl}/bundles/${zipName}`);
  console.log(`\nLes clients recevront la version ${version} à leur prochaine connexion.`);
}

main();
