// language: TypeScript, file: scripts/release.ts
// *Packs the committed app into a signed tarball the updater accepts:
//    npx tsx scripts/release.ts keygen   # once: Ed25519 key pair
//    npx tsx scripts/release.ts          # pack HEAD + sign -> release/
//  The daemon only stages a release whose .sig verifies with DRIVE_POOL_UPDATE_PUBKEY,
//  so an unsigned or tampered asset never becomes code on someone's machine.*
import { spawn } from "node:child_process";
import { createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const root = process.cwd();
const keyPath =
  process.env.DRIVE_POOL_UPDATE_SIGNING_KEY ??
  join(
    process.env.APPDATA ??
      join(process.env.HOME ?? process.env.USERPROFILE ?? ".", ".config"),
    "drive-pool",
    "update-signing.key",
  );

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true });
    let err = "";
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} saiu com ${code}: ${err}`)),
    );
  });
}

async function keygen(): Promise<void> {
  if (existsSync(keyPath)) {
    throw new Error(
      `já existe uma chave em ${keyPath}; apague/renomeie para gerar outra (releases antigos precisariam ser reassinados)`,
    );
  }
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  await mkdir(dirname(keyPath), { recursive: true });
  // wx: never overwrite an existing key
  await writeFile(keyPath, privateKey.export({ format: "pem", type: "pkcs8" }), {
    mode: 0o600,
    flag: "wx",
  });
  await chmod(keyPath, 0o600).catch(() => undefined); // no-op on Windows
  const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64");
  console.log(`chave privada: ${keyPath}  (faça backup; sem ela não se assina mais releases)`);
  console.log(`adicione ao .env (e nunca commite):\nDRIVE_POOL_UPDATE_PUBKEY=${spki}`);
}

async function packAndSign(): Promise<void> {
  if (!existsSync(keyPath)) {
    throw new Error(`sem chave de assinatura em ${keyPath}; rode: npx tsx scripts/release.ts keygen`);
  }
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { version: string };
  const version = pkg.version;
  const outDir = join(root, "release");
  await mkdir(outDir, { recursive: true });
  const name = `drive-pool-${version}.tar.gz`;
  const tarball = join(outDir, name);

  const dirty = await new Promise<string>((resolve) => {
    const child = spawn("git", ["status", "--porcelain"], { windowsHide: true });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.on("exit", () => resolve(out.trim()));
    child.on("error", () => resolve(""));
  });
  if (dirty) console.warn("aviso: há mudanças não commitadas; o tarball sai só do HEAD (git archive)");

  // -o with a .tar.gz name makes git infer the compressed format
  await run("git", ["archive", `--prefix=drive-pool-${version}/`, "-o", tarball, "HEAD"]);

  const data = await readFile(tarball);
  const keyPem = await readFile(keyPath);
  const signature = sign(null, data, keyPem);
  await writeFile(`${tarball}.sig`, `${signature.toString("base64")}\n`);

  const spki = createPublicKey(keyPem).export({ format: "der", type: "spki" }).toString("base64");
  console.log(`tarball: ${tarball}`);
  console.log(`assinatura: ${tarball}.sig`);
  console.log(`chave pública (DRIVE_POOL_UPDATE_PUBKEY): ${spki}`);
  console.log(`\npublique os dois como assets do release, por exemplo:`);
  console.log(
    `gh release create v${version} "${tarball}" "${tarball}.sig" --title "drive-pool ${version}" --notes "..."`,
  );
}

const cmd = process.argv[2];
if (cmd === "keygen") await keygen();
else await packAndSign();
