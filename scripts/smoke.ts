// language: TypeScript, file: scripts/smoke.ts
// *Dev smoke test of the core pieces that do not need Google: path rules, token vault
//  roundtrip/tamper, index versioning. Run with `npx tsx scripts/smoke.ts`.*
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { errorReason } from "../src/drive.ts";
import { verifyRelease } from "../src/updater.ts";
import { openDb } from "../src/db.ts";
import {
  freePath,
  insertFile,
  latestFile,
  listDuplicates,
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
import {
  indexFiles,
  matchesQuery,
  parseQuery,
  relevanceScore,
} from "../web/src/search.ts";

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

// duplicates: same sha256 on two active rows groups together; lone hashes are ignored
insertFile(db, {
  virtualPath: "/dup/a.bin",
  accountId: 1,
  driveFileId: "da",
  size: 100,
  sha256: "samehash",
  mime: "x",
  version: 1,
});
insertFile(db, {
  virtualPath: "/dup/b.bin",
  accountId: 1,
  driveFileId: "db",
  size: 100,
  sha256: "samehash",
  mime: "x",
  version: 1,
});
insertFile(db, {
  virtualPath: "/dup/c.bin",
  accountId: 1,
  driveFileId: "dc",
  size: 100,
  sha256: "otherhash",
  mime: "x",
  version: 1,
});
const dups = listDuplicates(db);
assert.equal(dups.length, 1);
assert.equal(dups[0].count, 2);
assert.equal(dups[0].wasted, 100);
assert.deepEqual(
  dups[0].files.map((f) => f.path),
  ["/dup/a.bin", "/dup/b.bin"],
);

// search parser: globs, operators, exclusions, dates, relevance (same module the UI runs)
const searchSet = indexFiles([
  {
    path: "/docs/nota.txt",
    mime: "text/plain",
    size: 1200,
    account: "a@gmail.com",
    createdAt: Date.UTC(2025, 0, 10),
    modifiedAt: Date.UTC(2025, 5, 1),
  },
  {
    path: "/docs/nota.pdf",
    mime: "application/pdf",
    size: 12 * 1024 * 1024,
    account: "b@work.com",
    createdAt: Date.UTC(2025, 0, 10),
    modifiedAt: Date.UTC(2025, 5, 1),
  },
  {
    path: "/fotos/Férias (2).JPG",
    mime: "image/jpeg",
    size: 3 * 1024 * 1024,
    account: "a@gmail.com",
    createdAt: Date.UTC(2024, 11, 31),
    modifiedAt: Date.UTC(2024, 11, 31),
  },
  {
    path: "/tmp/nota.tmp",
    mime: "application/octet-stream",
    size: 10,
    account: "a@gmail.com",
    createdAt: Date.UTC(2025, 2, 1),
    modifiedAt: Date.UTC(2025, 2, 1),
  },
]);
const run = (q: string) => {
  const parsed = parseQuery(q);
  return searchSet.filter((ix) => matchesQuery(ix, parsed)).map((ix) => ix.file.path);
};
assert.deepEqual(run("*.txt"), ["/docs/nota.txt"]);
assert.deepEqual(run("*.{png,jpg}"), ["/fotos/Férias (2).JPG"]);
assert.deepEqual(run("ferias"), ["/fotos/Férias (2).JPG"]); // accent-insensitive
assert.deepEqual(run("type:pdf"), ["/docs/nota.pdf"]);
assert.equal(run("type:image,pdf").length, 2);
assert.equal(run("ext:txt,tmp").length, 2); // ext list is OR, not AND
assert.deepEqual(run("size:>10mb"), ["/docs/nota.pdf"]);
assert.equal(run("size:1kb..4mb").length, 2);
assert.equal(run("account:gmail").length, 3);
assert.deepEqual(run("account:work"), ["/docs/nota.pdf"]);
assert.equal(run("in:/docs").length, 2);
assert.deepEqual(run("in:/docs *.txt"), ["/docs/nota.txt"]);
assert.equal(run("nota -tmp").length, 2);
assert.equal(run('"nota fiscal"').length, 0);
assert.equal(run("nota after:2025-05-01").length, 2);
assert.deepEqual(run("nota before:2025-05-01"), ["/tmp/nota.tmp"]);
assert.deepEqual(run("before:2025-01-01"), ["/fotos/Férias (2).JPG"]); // before is exclusive
assert.equal(run("after:2025-06-01").length, 2); // modifiedAt == boundary counts as after
assert.equal(run("-*.tmp").length, 3); // negated glob excludes the temp file
assert.deepEqual(run("tamano:>10mb"), ["/docs/nota.pdf"]); // Spanish size alias
assert.equal(run("cuenta:gmail").length, 3); // Spanish account alias
assert.deepEqual(run("dans:/docs *.txt"), ["/docs/nota.txt"]); // French folder alias
assert.equal(run("apres:2025-05-01 nota").length, 2); // French date alias
const rel = indexFiles([
  { path: "/archive/nota.txt", mime: "text/plain", size: 1, account: "a@b", createdAt: 1 },
  { path: "/nota.txt", mime: "text/plain", size: 1, account: "a@b", createdAt: 1 },
]);
const relQ = parseQuery("nota");
assert.ok(relevanceScore(rel[1], relQ) > relevanceScore(rel[0], relQ));

// release signature: the real bytes verify, a flipped byte and a bogus key do not
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64");
const payload = Buffer.from("drive-pool signed release payload");
const signature = sign(null, payload, privateKey).toString("base64");
assert.equal(verifyRelease(payload, signature, spki), true);
assert.equal(verifyRelease(Buffer.from("drive-pool signed release payloaX"), signature, spki), false);
assert.equal(verifyRelease(payload, signature, "bm90LWEta2V5"), false);
assert.equal(verifyRelease(payload, "AAAA", spki), false);

// Drive error parsing (retry logic keys off this reason)
assert.equal(
  errorReason('{"error":{"errors":[{"reason":"userRateLimitExceeded"}],"code":403}}'),
  "userRateLimitExceeded",
);
assert.equal(errorReason("not json"), null);

console.log("smoke ok");
