// language: TypeScript, file: src/server.ts
// *Fastify streaming routes must call reply.hijack() before writing to reply.raw, or
//  Fastify tries to send its own response after yours and the socket dies.*
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { open, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Readable } from "node:stream";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { addAccount, getAccount, listAccounts, removeAccount } from "./accounts.ts";
import { ensureDataDir, loadConfig } from "./config.ts";
import { openDb } from "./db.ts";
import {
  createEmptyFile,
  openDownload,
  revokeToken,
  trashFile,
  uploadResumable,
} from "./drive.ts";
import { PoolError } from "./errors.ts";
import {
  filesOnAccount,
  insertFile,
  latestFile,
  listFiles,
  logOp,
  markDeleted,
  nextVersion,
} from "./library.ts";
import { OAuthManager } from "./oauth.ts";
import { QuotaOracle } from "./quota.ts";
import { PlacementEngine } from "./router.ts";
import { type PlacementPolicy, readSettings, writeSettings } from "./settings.ts";
import { SyncEngine } from "./sync.ts";
import { formatBytes, normalizePath } from "./util.ts";
import { Vault } from "./vault.ts";
import { Updater } from "./updater.ts";

const cfg = loadConfig();
ensureDataDir(cfg);
const db = openDb(cfg);
const vault = new Vault(cfg);
const oauth = new OAuthManager(cfg, vault);
const quota = new QuotaOracle(db, oauth, cfg);
const placement = new PlacementEngine(db, quota);
const updater = new Updater(db, process.cwd(), cfg.port);
const syncEngine = new SyncEngine(db, oauth);

const app = Fastify({ logger: { level: "info" } });

// raw octet-stream bodies stay streams: a 5 GB upload never lands in RAM
app.addContentTypeParser("application/octet-stream", (_req, payload, done) => {
  done(null, payload);
});

app.setErrorHandler((err, _req, reply) => {
  const status =
    err instanceof PoolError
      ? err.status
      : typeof (err as { statusCode?: number }).statusCode === "number"
        ? (err as { statusCode: number }).statusCode
        : 500;
  const message = (err instanceof Error ? err.message : String(err)) || "erro interno";
  app.log.error({ status, message });
  reply.status(status).send({ error: { message } });
});

function openBrowser(url: string): void {
  const [cmd, args]: [string, string[]] =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  spawn(cmd, args, { detached: true, stdio: "ignore" }).unref();
}

function htmlPage(title: string, ok: boolean): string {
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>drive-pool</title>
<style>
  body { background:#0e0f12; color:#d7dae0; font:15px/1.5 ui-monospace,Consolas,monospace;
         display:grid; place-items:center; min-height:100vh; margin:0; }
  main { max-width:560px; padding:32px; border:1px solid #23262d; border-radius:12px; }
  h1 { font-size:16px; margin:0 0 12px; color:${ok ? "#7ee081" : "#ff6b6b"}; }
  p { margin:6px 0; color:#9aa0ab; }
</style></head>
<body><main><h1>${ok ? "conta conectada" : "falhou"}</h1><p>${title}</p>
<p>pode fechar esta janela e voltar ao terminal.</p></main></body></html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;",
  );
}

app.get("/health", async () => ({ ok: true }));

app.get("/status", async () => {
  const accounts = listAccounts(db);
  const files = db
    .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(size),0) AS bytes FROM files WHERE deleted_at IS NULL")
    .get() as { n: number; bytes: number };
  return {
    ok: true,
    daemon: `http://${cfg.host}:${cfg.port}`,
    dataDir: cfg.dataDir,
    version: await updater.currentVersion(),
    repoUrl: (await updater.repoSlug()) ? `https://github.com/${await updater.repoSlug()}` : null,
    accounts: accounts.length,
    totalLimit: accounts.reduce((s, a) => s + a.quota_limit, 0),
    totalUsed: accounts.reduce((s, a) => s + a.quota_used, 0),
    files: Number(files.n),
    bytes: Number(files.bytes),
  };
});

app.post("/accounts/connect", async (req) => {
  const url = oauth.startFlow();
  // open=0 lets a caller (tests, remote UI) take the URL without the daemon popping a browser
  const shouldOpen = (req.query as Record<string, string>).open !== "0";
  if (shouldOpen) openBrowser(url);
  return { url, opened: shouldOpen };
});

app.get("/auth/callback", async (req, reply) => {
  reply.type("text/html");
  const q = req.query as Record<string, string>;
  if (q.error) return htmlPage(escapeHtml(`autorização negada: ${q.error}`), false);
  if (!q.code || !q.state) return htmlPage("callback sem code/state", false);
  try {
    const identity = await oauth.completeFlow(q.code, q.state);
    const account = addAccount(db, {
      email: identity.email,
      displayName: identity.displayName,
      refreshTokenEnc: oauth.seal(identity.refreshToken),
      scope: identity.scope,
    });
    try {
      await quota.refresh(account, true);
    } catch {
      // quota will be fetched on first use instead
    }
    logOp(db, "connect", { email: identity.email }, { accountId: account.id });
    return htmlPage(escapeHtml(identity.email), true);
  } catch (err) {
    return htmlPage(escapeHtml(err instanceof Error ? err.message : String(err)), false);
  }
});

app.get("/accounts", async (req) => {
  const fresh = (req.query as Record<string, string>).fresh === "1";
  const rows = fresh ? await quota.refreshAll(true) : listAccounts(db);
  return rows.map((a) => ({
    id: a.id,
    email: a.email,
    displayName: a.display_name,
    status: a.status,
    quota: {
      limit: a.quota_limit,
      used: a.quota_used,
      free: Math.max(0, a.quota_limit - a.quota_used),
    },
    files: filesOnAccount(db, a.id),
  }));
});

app.delete("/accounts/:id", async (req) => {
  const id = Number((req.params as { id: string }).id);
  const account = getAccount(db, id);
  if (!account) throw new PoolError(404, "conta não existe no pool");
  const stats = filesOnAccount(db, id);
  const confirm = (req.query as Record<string, string>).confirm === "true";
  if (stats.count > 0 && !confirm) {
    throw new PoolError(
      409,
      `conta tem ${stats.count} arquivo(s) (${formatBytes(stats.bytes)}) no índice; repita com --force para remover mesmo assim`,
    );
  }
  try {
    await revokeToken(vault.open(account.refresh_token_enc));
  } catch {
    // token revoke is best effort; the local removal is what the operator asked for
  }
  db.prepare("DELETE FROM files WHERE account_id = ?").run(id);
  removeAccount(db, id);
  logOp(db, "disconnect", { email: account.email }, { filesRemoved: stats.count });
  return { removed: account.email, filesRemoved: stats.count };
});

app.get("/settings", async () => readSettings(db));

app.put("/settings", async (req) => {
  const body = (req.body ?? {}) as {
    placementPolicy?: PlacementPolicy;
    reserveMb?: number;
    autoUpdate?: boolean;
  };
  return writeSettings(db, body);
});

app.get("/update", async () => updater.state());

app.post("/update/check", async () => updater.check());

app.post("/update/apply", async () => updater.apply());

app.post("/sync", async (req) => {
  const q = req.query as Record<string, string>;
  const full = q.full === "1";
  if (q.account) {
    const account = listAccounts(db).find((a) => a.email === q.account);
    if (!account) throw new PoolError(404, `conta não encontrada: ${q.account}`);
    return [await syncEngine.syncAccount(account, full)];
  }
  return syncEngine.syncAll(full);
});

app.get("/files", async (req) => {
  const q = req.query as Record<string, string>;
  const prefix = q.prefix ? normalizePath(q.prefix) : "/";
  return listFiles(db, prefix).map((f) => ({
    path: f.virtual_path,
    size: f.size,
    mime: f.mime,
    version: f.version,
    account: getAccount(db, f.account_id)?.email ?? `#${f.account_id}`,
    driveFileId: f.drive_file_id,
    createdAt: f.created_at,
  }));
});

app.put("/files", async (req, reply) => {
  const q = req.query as Record<string, string>;
  const virtualPath = normalizePath(q.path ?? "");
  const body = req.body as Readable | undefined;
  if (!body || typeof (body as unknown as AsyncIterable<Buffer>)[Symbol.asyncIterator] !== "function") {
    throw new PoolError(400, "corpo bruto ausente; envie application/octet-stream");
  }

  const tmp = join(cfg.dataDir, "tmp", `${Date.now()}-${randomBytes(4).toString("hex")}`);
  const hash = createHash("sha256");
  let size = 0;
  const fh = await open(tmp, "w");
  try {
    for await (const chunk of body as unknown as AsyncIterable<Buffer>) {
      hash.update(chunk);
      await fh.write(chunk);
      size += chunk.length;
    }
  } finally {
    await fh.close();
  }

  try {
    const target = await placement.pick(size, virtualPath);
    const token = await oauth.accessTokenFor(target.account);
    const mime = String(req.headers["x-file-mime"] ?? "application/octet-stream");
    const name = basename(virtualPath);

    const driveId =
      size === 0
        ? (await createEmptyFile(token, name, mime)).id
        : (await uploadResumable(token, { filePath: tmp, name, mime, size })).id;

    const previous = latestFile(db, virtualPath);
    const version = nextVersion(db, virtualPath);
    const row = insertFile(db, {
      virtualPath,
      accountId: target.account.id,
      driveFileId: driveId,
      size,
      sha256: hash.digest("hex"),
      mime,
      version,
    });
    if (previous) {
      markDeleted(db, previous.id);
      try {
        const prevAccount = getAccount(db, previous.account_id);
        if (prevAccount) await trashFile(await oauth.accessTokenFor(prevAccount), previous.drive_file_id);
      } catch {
        // the index already points at the new version; a failed trash is logged by Drive only
      }
    }
    quota.credit(target.account.id, size);
    logOp(db, "put", { virtualPath, size }, { account: target.account.email, driveId, version });
    reply.status(201);
    return {
      virtualPath,
      account: target.account.email,
      driveFileId: driveId,
      size,
      sha256: row.sha256,
      version,
    };
  } finally {
    await rm(tmp, { force: true });
  }
});

app.get("/files/download", async (req, reply) => {
  const q = req.query as Record<string, string>;
  const virtualPath = normalizePath(q.path ?? "");
  const row = latestFile(db, virtualPath);
  if (!row) throw new PoolError(404, `não existe no pool: ${virtualPath}`);
  const account = getAccount(db, row.account_id);
  if (!account) throw new PoolError(410, "conta do arquivo foi removida do pool");
  const token = await oauth.accessTokenFor(account);
  const { stream, mime } = await openDownload(token, row.drive_file_id);

  reply.hijack();
  reply.raw.writeHead(200, {
    "content-type": mime ?? row.mime ?? "application/octet-stream",
    ...(row.size > 0 ? { "content-length": String(row.size) } : {}),
    "x-pool-account": account.email,
  });
  for await (const chunk of stream) {
    if (!reply.raw.write(chunk)) {
      await new Promise((r) => reply.raw.once("drain", r));
    }
  }
  reply.raw.end();
});

app.delete("/files", async (req) => {
  const q = req.query as Record<string, string>;
  const virtualPath = normalizePath(q.path ?? "");
  const row = latestFile(db, virtualPath);
  if (!row) throw new PoolError(404, `não existe no pool: ${virtualPath}`);
  const account = getAccount(db, row.account_id);
  if (account) {
    try {
      await trashFile(await oauth.accessTokenFor(account), row.drive_file_id);
    } catch (err) {
      if (q.force !== "1") {
        const msg = err instanceof Error ? err.message : String(err);
        throw new PoolError(
          502,
          `não consegui apagar no Drive de ${account.email}: ${msg} (force=1 remove só do índice)`,
        );
      }
    }
  }
  markDeleted(db, row.id);
  logOp(db, "rm", { virtualPath }, { account: account?.email ?? null, version: row.version });
  return { removed: virtualPath, version: row.version };
});

const webRoot = join(process.cwd(), "web", "dist");
if (existsSync(webRoot)) {
  await app.register(fastifyStatic, { root: webRoot, prefix: "/" });
} else {
  app.get("/", async () => ({
    ok: true,
    hint: "UI não buildada: rode `npm --prefix web run build`",
    api: ["/accounts", "/files", "/files/download", "/status", "/auth/callback"],
  }));
}

const missingCreds = !cfg.clientId || !cfg.clientSecret;
if (missingCreds) {
  app.log.warn(
    "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET ausentes: o daemon sobe, mas connect vai falhar até preencher o .env",
  );
}

await app.listen({ port: cfg.port, host: cfg.host });
app.log.info(`drive-pool daemon em http://${cfg.host}:${cfg.port} (dados em ${cfg.dataDir})`);

async function autoUpdateTick(): Promise<void> {
  if (!readSettings(db).autoUpdate) return;
  try {
    const checked = await updater.check();
    if (checked.available) await updater.stage();
  } catch (err) {
    app.log.warn({ err }, "auto-update falhou");
  }
}

if (readSettings(db).autoUpdate) {
  void autoUpdateTick();
  setInterval(() => void autoUpdateTick(), 24 * 60 * 60_000).unref();
}
