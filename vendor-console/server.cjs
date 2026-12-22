// ————— Console ÉDITEUR — licences, activations, télémétrie —————
// Serveur autonome (Node, zéro framework) :
//   POST /api/activate   → valide une clé, enregistre l'installation,
//                          renvoie une activation SIGNÉE Ed25519
//   POST /api/heartbeat  → point quotidien : version, activité, blocage éventuel
//   GET  /               → tableau de bord (Basic Auth) : installations,
//                          licences, création/révocation, blocage ciblé
// Env : VENDOR_DATABASE_URL, VENDOR_ADMIN_USER, VENDOR_ADMIN_PASSWORD, PORT
// Les clés Ed25519 sont générées automatiquement dans vendor-console/keys/.
"use strict";
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { PrismaClient } = require("@prisma/client");

const db = new PrismaClient();
const PORT = Number(process.env.PORT || 3100);
const ADMIN_USER = process.env.VENDOR_ADMIN_USER || "admin";
const ADMIN_PASSWORD = process.env.VENDOR_ADMIN_PASSWORD || "";
const KEYS_DIR = path.join(__dirname, "keys");
const GRACE_DAYS = 30;

// ————— Clés Ed25519 (générées au premier lancement) —————
function ensureKeys() {
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  const priv = path.join(KEYS_DIR, "activation_private.pem");
  const pubTxt = path.join(KEYS_DIR, "activation_public_key.txt");
  if (!fs.existsSync(priv)) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    fs.writeFileSync(priv, privateKey.export({ type: "pkcs8", format: "pem" }));
    const raw = publicKey.export({ type: "spki", format: "der" }); // 32 octets
    fs.writeFileSync(pubTxt, raw.toString("base64") + "\n");
    console.log("Clés Ed25519 générées dans", KEYS_DIR);
  }
  const privateKey = crypto.createPrivateKey(fs.readFileSync(priv));
  const publicKeyB64 = fs.readFileSync(pubTxt, "utf8").trim();
  const publicKey = crypto.createPublicKey({
    key: Buffer.from(publicKeyB64, "base64"),
    format: "der",
    type: "spki",
  });
  return { privateKey, publicKeyB64 };
}
const { privateKey, publicKeyB64 } = ensureKeys();

function signActivation(payloadObj) {
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64");
  const sig = crypto.sign(null, Buffer.from(payloadB64, "utf8"), privateKey);
  return { payloadB64, sigB64: sig.toString("base64") };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = "";
    req.on("data", (c) => { b += c; if (b.length > 1e6) reject(new Error("body trop grand")); });
    req.on("end", () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } });
  });
}

function json(res, code, obj) {
  const s = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(s) });
  res.end(s);
}

function basicAuth(req) {
  const h = req.headers.authorization || "";
  if (!h.startsWith("Basic ")) return false;
  const [u, p] = Buffer.from(h.slice(6), "base64").toString("utf8").split(":");
  return u === ADMIN_USER && p === ADMIN_PASSWORD;
}

function ipOf(req) {
  return (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").toString().split(",")[0].trim();
}

function licenseExpired(lic) {
  return !!lic.expiresAt && lic.expiresAt.getTime() < Date.now();
}

// ————— API publiques (consommées par les clients) —————
async function handleActivate(req, res) {
  try {
    const b = await readBody(req);
    const key = String(b.key || "").trim().toUpperCase();
    const installId = String(b.installId || "").trim();
    if (!key || !installId) return json(res, 400, { ok: false, error: "Clé et identifiant d'installation requis." });

    const lic = await db.license.findUnique({ where: { key }, include: { activations: true } });
    if (!lic) return json(res, 403, { ok: false, error: "Clé de licence inconnue." });
    if (lic.status !== "ACTIVE") return json(res, 403, { ok: false, error: "Cette licence a été révoquée." });
    if (licenseExpired(lic)) return json(res, 403, { ok: false, error: "Cette licence a expiré." });

    const others = lic.activations.filter((a) => a.installId !== installId && !a.blocked);
    if (others.length >= lic.seats) {
      return json(res, 403, { ok: false, error: `Licence déjà utilisée sur ${others.length} installation(s) (limite ${lic.seats}).` });
    }

    const act = await db.activation.upsert({
      where: { installId },
      create: {
        licenseId: lic.id, installId,
        agencyName: String(b.agencyName || "—").slice(0, 200),
        contactName: String(b.contactName || "").slice(0, 200) || null,
        contactPhone: String(b.contactPhone || "").slice(0, 40) || null,
        contactEmail: String(b.contactEmail || "").slice(0, 200) || null,
        fingerprint: String(b.fingerprint || "").slice(0, 128),
        osInfo: String(b.osInfo || "").slice(0, 120) || null,
        firstIp: ipOf(req),
      },
      update: { licenseId: lic.id, blocked: false, firstIp: ipOf(req) },
    });
    await db.heartbeat.create({
      data: { activationId: act.id, licenseId: lic.id, version: String(b.version || "?"), ip: ipOf(req) },
    });
    await db.activation.update({ where: { id: act.id }, data: { lastSeen: new Date(), lastVersion: String(b.version || "?") } });

    const payload = {
      installId, key, licenseId: lic.id,
      agencyName: String(b.agencyName || ""),
      graceDays: GRACE_DAYS,
      licenseExpiresAt: lic.expiresAt ? lic.expiresAt.toISOString() : null,
      issuedAt: new Date().toISOString(),
    };
    const { payloadB64, sigB64 } = signActivation(payload);

    return json(res, 200, {
      ok: true,
      payloadB64, sigB64,
      publicKeyB64,
      graceDays: GRACE_DAYS,
      license: { label: lic.label, expiresAt: payload.licenseExpiresAt },
    });
  } catch (e) {
    console.error("[activate]", e);
    return json(res, 500, { ok: false, error: "Erreur serveur" });
  }
}

async function handleHeartbeat(req, res) {
  try {
    const b = await readBody(req);
    const installId = String(b.installId || "").trim();
    const act = await db.activation.findUnique({ where: { installId }, include: { license: true } });
    if (!act) return json(res, 404, { ok: false, blocked: true, reason: "Installation inconnue" });

    const blocked = act.blocked || act.license.status !== "ACTIVE" || licenseExpired(act.license);
    await db.heartbeat.create({
      data: {
        activationId: act.id, licenseId: act.licenseId,
        version: String(b.version || "?").slice(0, 20),
        userCount: Number.isFinite(+b.userCount) ? Math.max(0, Math.floor(+b.userCount)) : null,
        activityAt: b.activityAt ? new Date(b.activityAt) : null,
        ip: ipOf(req),
      },
    });
    await db.activation.update({
      where: { installId },
      data: {
        lastSeen: new Date(),
        lastVersion: String(b.version || "?").slice(0, 20),
        lastIp: ipOf(req),
        userCount: Number.isFinite(+b.userCount) ? Math.max(0, Math.floor(+b.userCount)) : null,
        activityAt: b.activityAt ? new Date(b.activityAt) : act.activityAt,
      },
    });
    return json(res, 200, { ok: true, blocked, reason: blocked ? "Licence révoquée ou expirée — contactez l'éditeur." : undefined });
  } catch (e) {
    console.error("[heartbeat]", e);
    return json(res, 500, { ok: false });
  }
}

// ————— Tableau de bord éditeur —————
function esc(s) { return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

async function dashboard(res) {
  const [acts, lics] = await Promise.all([
    db.activation.findMany({ include: { license: true }, orderBy: { lastSeen: "desc" } }),
    db.license.findMany({ include: { activations: true }, orderBy: { createdAt: "desc" } }),
  ]);
  const now = Date.now();
  const active7 = acts.filter((a) => a.lastSeen && now - a.lastSeen.getTime() < 7 * 864e5).length;
  const rows = acts.map((a) => {
    const stale = !a.lastSeen || now - a.lastSeen.getTime() > 30 * 864e5;
    const revoked = a.blocked || a.license.status !== "ACTIVE" || licenseExpired(a.license);
    return `<tr>
      <td><b>${esc(a.agencyName)}</b><br><small>${esc(a.contactName || "")} ${esc(a.contactPhone || "")}</small></td>
      <td><code>${esc(a.license.key)}</code><br><small>${esc(a.license.label)}</small></td>
      <td>${esc(a.lastVersion || "—")}</td>
      <td class="${stale ? "bad" : "ok"}">${a.lastSeen ? esc(a.lastSeen.toISOString().slice(0, 16).replace("T", " ")) : "jamais"}<br><small>${esc(a.lastIp || "")}</small></td>
      <td>${esc(String(a.userCount ?? "—"))}</td>
      <td>${revoked ? '<span class="pill bad">bloquée</span>' : '<span class="pill ok">active</span>'}</td>
      <td>
        <form method="post" action="/admin/installation/toggle">
          <input type="hidden" name="installId" value="${esc(a.installId)}">
          <input type="hidden" name="blocked" value="${a.blocked ? "0" : "1"}">
          <button>${a.blocked ? "Débloquer" : "Bloquer"}</button>
        </form>
      </td>
    </tr>`;
  }).join("");
  const licRows = lics.map((l) => {
    const used = l.activations.filter((a) => !a.blocked).length;
    const expired = licenseExpired(l);
    return `<tr>
      <td><code>${esc(l.key)}</code></td><td>${esc(l.label)}</td>
      <td>${used}/${l.seats}</td>
      <td>${l.expiresAt ? esc(l.expiresAt.toISOString().slice(0, 10)) : "illimitée"} ${expired ? '<span class="pill bad">expirée</span>' : ""}</td>
      <td>${l.status === "ACTIVE" ? '<span class="pill ok">ACTIVE</span>' : '<span class="pill bad">RÉVOQUÉE</span>'}</td>
      <td>
        <form method="post" action="/admin/license/toggle" style="display:inline">
          <input type="hidden" name="id" value="${esc(l.id)}">
          <input type="hidden" name="status" value="${l.status === "ACTIVE" ? "REVOKED" : "ACTIVE"}">
          <button>${l.status === "ACTIVE" ? "Révoquer" : "Restaurer"}</button>
        </form>
      </td>
    </tr>`;
  }).join("");

  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Domaine — console éditeur</title>
  <style>
    body{font:14px/1.5 system-ui;margin:24px;color:#1a1a1a}
    h1{font-size:20px} h2{font-size:16px;margin-top:28px}
    table{border-collapse:collapse;width:100%}
    td,th{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top;font-size:13px}
    th{background:#f5f5f5}
    .pill{padding:1px 8px;border-radius:99px;font-size:12px}
    .ok{background:#e7f6ec}.bad{background:#fdeaea}
    button{cursor:pointer}
    .stats{display:flex;gap:28px;margin:12px 0 4px}
    .stats b{font-size:22px;display:block}
    form.inline{display:flex;gap:8px;align-items:end;flex-wrap:wrap}
    input{padding:5px 7px}
  </style></head><body>
  <h1>Domaine — console éditeur</h1>
  <div class="stats">
    <span><b>${acts.length}</b>installations</span>
    <span><b>${active7}</b>actives (7 j)</span>
    <span><b>${lics.filter((l) => l.status === "ACTIVE").length}</b>licences actives</span>
    <span><b>${publicKeyB64.slice(0, 12)}…</b>clé publique</span>
  </div>

  <h2>Créer une licence</h2>
  <form method="post" action="/admin/license/create" class="inline">
    <input name="label" placeholder="Libellé (ex. Agence Kagna — 2026)" size="34" required>
    <input name="seats" type="number" min="1" value="2" size="3" title="Installations simultanées">
    <input name="expiresAt" type="date" title="Expiration (vide = illimitée)">
    <button>Créer</button>
  </form>

  <h2>Licences</h2>
  <table><tr><th>Clé</th><th>Libellé</th><th>Utilisation</th><th>Expiration</th><th>Statut</th><th></th></tr>${licRows}</table>

  <h2>Installations client</h2>
  <table><tr><th>Agence / contact</th><th>Licence</th><th>Version</th><th>Vu pour la dernière fois</th><th>Utilisateurs</th><th>Statut</th><th></th></tr>${rows}</table>
  </body></html>`;
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(html);
}

function keyGen() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const block = () => Array.from({ length: 4 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("");
  return `DOM-${block()}-${block()}-${block()}`;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  try {
    if (url.pathname === "/api/activate" && req.method === "POST") return await handleActivate(req, res);
    if (url.pathname === "/api/heartbeat" && req.method === "POST") return await handleHeartbeat(req, res);

    // — Zone administrateur (Basic Auth) —
    if (!basicAuth(req)) {
      res.writeHead(401, { "WWW-Authenticate": 'Basic realm="Console editeur"' });
      return res.end("Authentification requise");
    }
    if (url.pathname === "/" && req.method === "GET") return await dashboard(res);

    if (url.pathname === "/admin/license/create" && req.method === "POST") {
      const body = new URLSearchParams(await readRaw(req));
      const lic = await db.license.create({
        data: {
          key: keyGen(),
          label: (body.get("label") || "Licence").slice(0, 200),
          seats: Math.max(1, parseInt(body.get("seats") || "2", 10) || 2),
          expiresAt: body.get("expiresAt") ? new Date(body.get("expiresAt")) : null,
        },
      });
      return json(res, 200, { ok: true, key: lic.key });
    }
    if (url.pathname === "/admin/license/toggle" && req.method === "POST") {
      const body = new URLSearchParams(await readRaw(req));
      await db.license.update({ where: { id: body.get("id") }, data: { status: body.get("status") === "ACTIVE" ? "ACTIVE" : "REVOKED" } });
      res.writeHead(302, { Location: "/" }); return res.end();
    }
    if (url.pathname === "/admin/installation/toggle" && req.method === "POST") {
      const body = new URLSearchParams(await readRaw(req));
      await db.activation.update({ where: { installId: body.get("installId") }, data: { blocked: body.get("blocked") === "1" } });
      res.writeHead(302, { Location: "/" }); return res.end();
    }
    return json(res, 404, { error: "Introuvable" });
  } catch (e) {
    console.error("[http]", e);
    return json(res, 500, { error: "Erreur serveur" });
  }
});

function readRaw(req) {
  return new Promise((resolve, reject) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => resolve(b));
    req.on("error", reject);
  });
}

server.listen(PORT, () => {
  console.log(`Console éditeur : http://localhost:${PORT}  (Basic Auth: ${ADMIN_USER})`);
  console.log(`Clé publique d'activation (à embarquer chez les clients) :`);
  console.log(publicKeyB64);
});
