// language: TypeScript, file: scripts/make-icon.ts
// *Hand-rolled 64x64 PNG: no image library on the bench, so raw RGBA + zlib deflate.
//  Run: npx tsx scripts/make-icon.ts assets/icon.png*
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 64;
const H = 64;
const px = Buffer.alloc(W * H * 4);

function set(x: number, y: number, r: number, g: number, b: number, a = 255): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4;
  const sa = a / 255;
  const da = px[i + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA === 0) return;
  px[i] = Math.round((r * sa + px[i] * da * (1 - sa)) / outA);
  px[i + 1] = Math.round((g * sa + px[i + 1] * da * (1 - sa)) / outA);
  px[i + 2] = Math.round((b * sa + px[i + 2] * da * (1 - sa)) / outA);
  px[i + 3] = Math.round(outA * 255);
}

function inRoundedRect(
  x: number,
  y: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number,
): boolean {
  const x1 = x0 + w;
  const y1 = y0 + h;
  if (x < x0 || y < y0 || x >= x1 || y >= y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (!inRoundedRect(x, y, 2, 2, 60, 60, 14)) continue;
    if (inRoundedRect(x, y, 3, 3, 58, 58, 13)) set(x, y, 0x14, 0x16, 0x1b);
    else set(x, y, 0x2c, 0x30, 0x38);
  }
}

// three stacked drive plates
for (let i = 0; i < 3; i++) {
  const y0 = 32 + i * 8;
  for (let y = y0; y < y0 + 5; y++) {
    for (let x = 16; x < 48; x++) {
      if (inRoundedRect(x, y, 16, y0, 32, 5, 2)) set(x, y, 0x7a, 0x82, 0x90);
    }
  }
}

// green status dot with a soft glow
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const d = Math.hypot(x - 32, y - 22);
    if (d <= 9) set(x, y, 0x7e, 0xe0, 0x81, Math.round(90 * (1 - d / 9)));
    if (d <= 5) set(x, y, 0x7e, 0xe0, 0x81);
  }
}

const raw = Buffer.alloc((W * 4 + 1) * H);
for (let y = 0; y < H; y++) {
  raw[y * (W * 4 + 1)] = 0; // filter: none
  px.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4);
}

const table = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  table[n] = c;
}
function crc32(buf: Buffer): number {
  let c = -1;
  for (const byte of buf) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw)),
  chunk("IEND", Buffer.alloc(0)),
]);
const out = process.argv[2] ?? "assets/icon.png";
writeFileSync(out, png);
console.log(`ok: ${out}`);
