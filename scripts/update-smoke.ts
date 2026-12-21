// language: TypeScript, file: scripts/update-smoke.ts
// *Feeds the Updater a locally built release tarball: extract, stage, apply the swap with
//  backup, no GitHub and no daemon restart. Run: npx tsx scripts/update-smoke.ts*
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db.ts";
import { setRaw } from "../src/settings.ts";
import { Updater } from "../src/updater.ts";

process.env.DRIVE_POOL_NO_RESTART = "1";

const work = mkdtempSync(join(tmpdir(), "pool-update-smoke-"));
const appRoot = join(work, "app");
mkdirSync(join(appRoot, "src"), { recursive: true });
mkdirSync(join(appRoot, "logs"), { recursive: true });
writeFileSync(
  join(appRoot, "package.json"),
  JSON.stringify({ name: "drive-pool", version: "0.1.0", dependencies: { fastify: "^5.0.0" } }, null, 2),
);
writeFileSync(join(appRoot, "src", "marker.txt"), "old");

// fake release tree: drive-pool-0.1.1/ with a version bump only
const release = join(work, "release", "drive-pool-0.1.1");
mkdirSync(join(release, "src"), { recursive: true });
writeFileSync(
  join(release, "package.json"),
  JSON.stringify({ name: "drive-pool", version: "0.1.1", dependencies: { fastify: "^5.0.0" } }, null, 2),
);
writeFileSync(join(release, "src", "marker.txt"), "new");
const tarball = join(work, "release.tar.gz");
execFileSync("tar", ["-czf", tarball, "-C", join(work, "release"), "drive-pool-0.1.1"]);

const db = openDb({ dbPath: join(work, "pool.db") } as never);
const updater = new Updater(db, appRoot, 7331);

setRaw(db, "update_latest", "v0.1.1");
setRaw(db, "update_checked_at", String(Date.now()));
await updater.stageFromTarball("v0.1.1", tarball);

const state = await updater.state();
assert.equal(state.available, true);
assert.equal(state.staged, true);

const result = await updater.apply();
assert.equal(result.to, "v0.1.1");
assert.equal(readFileSync(join(appRoot, "src", "marker.txt"), "utf8"), "new");
assert.equal(JSON.parse(readFileSync(join(appRoot, "package.json"), "utf8")).version, "0.1.1");
assert.equal(readFileSync(join(appRoot, ".backup", "0.1.0", "src", "marker.txt"), "utf8"), "old");

// a second apply without anything staged fails cleanly
await assert.rejects(() => updater.apply());

console.log("update smoke ok");
