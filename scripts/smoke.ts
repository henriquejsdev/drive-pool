// language: TypeScript, file: scripts/smoke.ts
// *Dev smoke test of the core pieces that do not need Google: path rules, token vault
//  roundtrip/tamper, index versioning. Run with `npx tsx scripts/smoke.ts`.*
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { errorReason } from "../src/drive.ts";
import { openDb } from "../src/db.ts";
import {
  freePath,
  insertFile,
  latestFile,
  listLargest,
  listTrash,
  markDeleted,
  nextVersion,
  purgeRow,
  renameFile,
  restoreRow,
  trashStats,
} from "../src/library.ts";
import { escapeLike, normalizePath, quotaBar } from "../src/util.ts";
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
markDeleted(db, latestFile(db, "/f.bin")!.id, "version");
assert.equal(latestFile(db, "/f.bin")?.drive_file_id, "d1");

// trash: source is recorded once, restore brings the row back, purge drops it
const v2 = db.prepare("SELECT * FROM files WHERE drive_file_id = 'd2'").get() as { id: number };
assert.equal((v2 as unknown as { trash_source: string }).trash_source, "version");
assert.equal(listTrash(db).length, 1);
assert.equal(trashStats(db).bytes, 20);
restoreRow(db, v2.id, "/f.bin");
assert.equal(latestFile(db, "/f.bin")?.drive_file_id, "d2");
assert.equal(listTrash(db).length, 0);
markDeleted(db, v2.id, "pool");
purgeRow(db, v2.id);
assert.equal(latestFile(db, "/f.bin")?.drive_file_id, "d1");

// rename locks the path and refuses collisions; freePath adds the (2) suffix
const moved = renameFile(db, "/f.bin", "/docs/renamed.bin");
assert.equal(moved.path_locked, 1);
assert.equal(latestFile(db, "/docs/renamed.bin")?.id, moved.id);
assert.throws(() => renameFile(db, "/docs/renamed.bin", "/docs/renamed.bin"));
insertFile(db, {
  virtualPath: "/docs/renamed.bin",
  accountId: 1,
  driveFileId: "d3",
  size: 50,
  sha256: "h3",
  mime: "x",
  version: 2,
});
assert.equal(freePath(db, "/docs/renamed.bin", -1), "/docs/renamed (2).bin");

// largest files ordering
assert.equal(listLargest(db, undefined, 10)[0].drive_file_id, "d3");
assert.equal(listLargest(db, 1, 10).length, 2);

// LIKE escape keeps `_` and `%` literal
assert.equal(escapeLike("a_b%c"), "a\\_b\\%c");

// path validation rejects control characters and overlong segments
assert.throws(() => normalizePath("/a\u0000b"), /controle/);
assert.throws(() => normalizePath("/" + "x".repeat(300)), /segmento/);

// quota bar edges
assert.equal(quotaBar(0, 100, 10), "░".repeat(10));
assert.equal(quotaBar(50, 100, 10), "█".repeat(5) + "░".repeat(5));
assert.equal(quotaBar(0, 0, 4), "░".repeat(4));

// Drive error parsing (retry logic keys off this reason)
assert.equal(
  errorReason('{"error":{"errors":[{"reason":"userRateLimitExceeded"}],"code":403}}'),
  "userRateLimitExceeded",
);
assert.equal(errorReason("not json"), null);

console.log("smoke ok");
