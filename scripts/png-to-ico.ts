// language: TypeScript, file: scripts/png-to-ico.ts
// *Wraps one PNG into a single-image ICO. PNG-compressed icon entries are valid since
//  Vista, so no BMP re-encoding is needed. Run: npx tsx scripts/png-to-ico.ts in.png out.ico*
import { readFileSync, writeFileSync } from "node:fs";

const [, , input, output] = process.argv;
if (!input || !output) {
  console.error("uso: tsx scripts/png-to-ico.ts <input.png> <output.ico>");
  process.exit(1);
}

const png = readFileSync(input);
const width = png.readUInt32BE(16);
const height = png.readUInt32BE(20);

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(1, 4); // one image

const entry = Buffer.alloc(16);
entry[0] = width >= 256 ? 0 : width; // 0 means 256
entry[1] = height >= 256 ? 0 : height;
entry[2] = 0; // palette size
entry[3] = 0; // reserved
entry.writeUInt16LE(1, 4); // color planes
entry.writeUInt16LE(32, 6); // bits per pixel
entry.writeUInt32LE(png.length, 8);
entry.writeUInt32LE(22, 12); // offset of the PNG

writeFileSync(output, Buffer.concat([header, entry, png]));
console.log(`ok: ${output} (${width}x${height})`);
