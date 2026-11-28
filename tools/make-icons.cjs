// Generates extension/icons/*.png with no dependencies. Run: node tools/make-icons.cjs
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const c = size / 2, r = size * 0.48, ring = size * 0.30, ringW = Math.max(1.2, size * 0.07);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
      let rgba = [0, 0, 0, 0];
      const inside = Math.min(1, Math.max(0, r - d + 0.5));
      if (inside > 0) rgba = [37, 99, 235, Math.round(255 * inside)];
      // white clock ring + hand
      const onRing = Math.abs(d - ring) < ringW / 2;
      const hand = (Math.abs(x + 0.5 - c) < ringW / 2 && y + 0.5 < c && y + 0.5 > c - ring * 0.75) ||
                   (Math.abs(y + 0.5 - c) < ringW / 2 && x + 0.5 > c && x + 0.5 < c + ring * 0.55);
      if (inside > 0 && (onRing || hand)) rgba = [255, 255, 255, rgba[3]];
      raw.set(rgba, y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
}
const out = path.join(__dirname, "..", "extension", "icons");
fs.mkdirSync(out, { recursive: true });
for (const s of [16, 32, 48, 128]) fs.writeFileSync(path.join(out, `icon${s}.png`), png(s));
console.log("icons written to", out);
