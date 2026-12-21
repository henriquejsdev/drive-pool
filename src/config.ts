// language: TypeScript, file: src/config.ts
// *process.loadEnvFile is native in Node >= 21.7; if .env is absent we fall through to the
//  real environment so the daemon can run from a service or a script.*
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export interface Config {
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  keyPath: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string[];
  quotaCacheTtlMs: number;
}

export function loadConfig(): Config {
  try {
    process.loadEnvFile(resolve(process.cwd(), ".env"));
  } catch {
    // no .env on this bench: environment variables are the fallback
  }

  const port = Number(process.env.PORT ?? 7331);
  const dataDir =
    process.env.DRIVE_POOL_DATA ?? join(process.env.APPDATA ?? homedir(), "drive-pool");

  return {
    port,
    host: "127.0.0.1",
    dataDir,
    dbPath: join(dataDir, "pool.db"),
    keyPath: join(dataDir, "master.key"),
    clientId: process.env.GOOGLE_CLIENT_ID ?? "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
    redirectUri: `http://127.0.0.1:${port}/auth/callback`,
    scopes: [
      "https://www.googleapis.com/auth/drive",
      "https://www.googleapis.com/auth/userinfo.email",
    ],
    quotaCacheTtlMs: 5 * 60_000,
  };
}

export function ensureDataDir(cfg: Config): void {
  if (!existsSync(cfg.dataDir)) mkdirSync(cfg.dataDir, { recursive: true });
  const tmp = join(cfg.dataDir, "tmp");
  if (!existsSync(tmp)) mkdirSync(tmp, { recursive: true });
}
