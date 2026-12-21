// language: TypeScript, file: scripts/update-check.ts
// *One-shot update check against GitHub using a scratch DB, so the real pool.db is
//  untouched. Private repos need GITHUB_TOKEN in the environment.
//  Run: npx tsx scripts/update-check.ts*
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db.ts";
import { Updater } from "../src/updater.ts";

const db = openDb({ dbPath: join(mkdtempSync(join(tmpdir(), "pool-check-")), "pool.db") } as never);
const updater = new Updater(db, process.cwd(), 7331);
const state = await updater.check();
console.log(JSON.stringify(state, null, 2));
