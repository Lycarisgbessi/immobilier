// Génère installer/app.ico — icône « Domaine » (or champagne #B08D57, skyline ivoire)
// PNG-embarqué dans ICO (32×32 + 16×16). Zéro dépendance : zlib + CRC manuels.
"use strict";
const zlib = require("zlib");
const fs = require("fs");

// ——— mini-encodeur PNG (RGBA non entrelacé) ———
function crc32(buf) {
  let c, table = [];
  for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}
function png(size, draw) {
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [r, g, b, a] = draw(x, y, size);
    const i = (y * size + x) * 4;
    px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8 bits, RGBA
  // filtre 0 sur chaque ligne
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ——— dessin : fond or arrondi + skyline ivoire (3 immeubles) ———
const GOLD = [176, 141, 87, 255];   // #B08D57
const GOLD_DARK = [140, 110, 60, 255];
const IVORY = [250, 248, 244, 255]; // #FAF8F4
function inRounded(x, y, s, m, rad) {
  const xi = Math.min(Math.max(x, m), s - 1 - m), yi = Math.min(Math.max(y, m), s - 1 - m);
  const dx = x - xi, dy = y - yi;
  if (dx * dx + dy * dy > rad * rad && (dx > 0 || dy > 0) && (x < m || x > s - 1 - m || y < m || y > s - 1 - m)) {
    return dx * dx + dy * dy <= rad * rad ? true : (dx * dx + dy * dy <= (rad + 1) * (rad + 1) ? true : false);
  }
  return x >= m && x <= s - 1 - m && y >= m && y <= s - 1 - m;
}
function draw(x, y, s) {
  const m = Math.max(1, Math.round(s / 16)), rad = Math.round(s / 6);
  if (!inRounded(x, y, s, m, rad)) return [0, 0, 0, 0];
  // bordure intérieure discrète
  const m2 = m + Math.max(1, Math.round(s / 24));
  if (x < m2 || x > s - 1 - m2 || y < m2 || y > s - 1 - m2) return GOLD_DARK;
  // skyline : 3 immeubles ivoire ancrés en bas
  const u = s / 32; // unité
  const buildings = [
    { x: 6 * u, w: 6 * u, top: 12 * u },
    { x: 14 * u, w: 8 * u, top: 8 * u },
    { x: 24 * u, w: 4 * u, top: 15 * u },
  ];
  for (const b of buildings) {
    if (x >= b.x && x < b.x + b.w && y >= b.top && y < 26 * u) {
      // fenêtres or foncé (petits carrés réguliers)
      const wx = (x - b.x) % (2 * u), wy = (y - b.top) % (2.5 * u);
      if (wx >= 0.5 * u && wx < 1.5 * u && wy >= 0.6 * u && wy < 1.4 * u && y < 24 * u) return GOLD_DARK;
      return IVORY;
    }
  }
  return GOLD;
}

// ——— assemblage ICO (images PNG embarquées) ———
const img32 = png(32, draw), img16 = png(16, draw);
function icoEntry(pngBuf, size) {
  const h = Buffer.alloc(16);
  h[0] = size; h[1] = size; h[2] = 0; h[3] = 0;
  h.writeUInt16LE(1, 4); h.writeUInt16LE(32, 6); // plan, bpp
  h.writeUInt32LE(pngBuf.length, 8);
  h.writeUInt32LE(22, 12); // offset (6 + 16*2)
  return h;
}
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); header.writeUInt16LE(2, 4); // 2 images
const ico = Buffer.concat([
  header,
  icoEntry(img32, 32),
  icoEntry(img16, 16),
  img32,
  img16,
]);
fs.writeFileSync(__dirname + "/app.ico", ico);
console.log("app.ico généré (" + ico.length + " octets, 32+16 px)");
