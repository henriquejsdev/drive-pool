// language: TypeScript, file: scripts/smoke.ts
// *Dev smoke test of the core pieces that do not need Google: path rules, token vault
//  roundtrip/tamper, index versioning. Run with `npx tsx scripts/smoke.ts`.*
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db.ts";
import { insertFile, latestFile, markDeleted, nextVersion } from "../src/library.ts";
import { normalizePath, quotaBar } from "../src/util.ts";
import { Vault } from "../src/vault.ts";

// path rules
assert.equal(normalizePath("docs/a.txt"), "/docs/a.txt");
assert.equal(normalizePath("/"), "/");
assert.equal(normalizePath("a\\b"), "/a/b");
assert.throws(() => normalizePath("../etc"), /\.\./);
assert.throws(() => normalizePath(""), /vazio/);

// vault: roundtrip, ciphertext differs, tamper fails auth
const dir = mkdtempSync(join(tmpdir(), "pool-smoke-"));
const cfg = { dataDir: dir, dbPath: join(dir, "pool.db"), keyPath: join(dir, "master.key") };
const vault = new Vault(cfg as never);
const sealed = vault.seal("refresh-token-secreto");
assert.equal(vault.open(sealed), "refresh-token-secreto");
assert.notEqual(sealed, "refresh-token-secreto");
const raw = Buffer.from(sealed, "base64");
raw[raw.length - 1] ^= 1;
assert.throws(() => vault.open(raw.toString("base64")));

// index: versions, latest resolution, soft delete
const db = openDb(cfg as never);
db.prepare("INSERT INTO accounts (email, refresh_token_enc, created_at) VALUES (?, ?, ?)").run(
  "a@b.c",
  "x",
  Date.now(),
);
assert.equal(nextVersion(db, "/f.bin"), 1);
insertFile(db, {
  virtualPath: "/f.bin",
  accountId: 1,
  driveFileId: "d1",
  size: 10,
  sha256: "h1",
  mime: "x",
  version: 1,
});
insertFile(db, {
  virtualPath: "/f.bin",
  accountId: 1,
  driveFileId: "d2",
  size: 20,
  sha256: "h2",
  mime: "x",
  version: 2,
});
assert.equal(latestFile(db, "/f.bin")?.drive_file_id, "d2");
markDeleted(db, latestFile(db, "/f.bin")!.id);
assert.equal(latestFile(db, "/f.bin")?.drive_file_id, "d1");

// quota bar edges
assert.equal(quotaBar(0, 100, 10), "░".repeat(10));
assert.equal(quotaBar(50, 100, 10), "█".repeat(5) + "░".repeat(5));
assert.equal(quotaBar(0, 0, 4), "░".repeat(4));

console.log("smoke ok");
