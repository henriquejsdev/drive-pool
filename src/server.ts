// language: TypeScript, file: src/server.ts
// *Fastify streaming routes must call reply.hijack() before writing to reply.raw, or
//  Fastify tries to send its own response after yours and the socket dies.*
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { open, rm, statfs } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { addAccount, getAccount, listAccounts, removeAccount } from "./accounts.ts";
import { ensureDataDir, loadConfig } from "./config.ts";
import { openDb } from "./db.ts";
import {
  DriveError,
  createEmptyFile,
  deletePermanently,
  fetchThumbnail,
  openDownload,
  revokeToken,
  setTrashed,
  trashFile,
  uploadResumable,
} from "./drive.ts";
import type { AccountRow, FileRow } from "./db.ts";
import { PoolError } from "./errors.ts";
import {
  createFolder,
  deleteFolder,
  filesOnAccount,
  freePath,
  getFileRow,
  insertFile,
  latestFile,
  listDuplicates,
  listFiles,
  listFolders,
  listLargest,
  listTrash,
  logOp,
  markDeleted,
  nextVersion,
  purgeRow,
  renameFile,
  renameFolder,
  restoreRow,
  trashStats,
} from "./library.ts";
import { OAuthManager } from "./oauth.ts";
import { QuotaOracle } from "./quota.ts";
import { PlacementEngine } from "./router.ts";
import { type PlacementPolicy, readSettings, writeSettings } from "./settings.ts";
import { SyncEngine } from "./sync.ts";
import { basenameOf, formatBytes, normalizePath } from "./util.ts";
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

const app = Fastify({
  logger: {
    level: "info",
    // never let a bearer token or cookie reach the log file
    redact: ["req.headers.authorization", "req.headers.cookie"],
    serializers: {
      req(req: { method?: string; url?: string; headers?: Record<string, unknown>; ip?: string }) {
        const url = req.url ?? "";
        const host = req.headers?.host;
        return {
          method: req.method,
          // the OAuth callback carries ?code=&state= in the query; keep it out of the log
          url: url.startsWith("/auth/callback") ? "/auth/callback" : url,
          host: typeof host === "string" ? host : undefined,
          remoteAddress: req.ip,
        };
      },
    },
  },
});

// ---------- local-only security guard ----------
// The daemon listens on loopback, but any web page open in the same browser can still
// send requests to 127.0.0.1 (CSRF) or resolve its own domain here (DNS rebinding).
// Host allowlist kills rebinding; Origin/Sec-Fetch-Site check kills cross-site writes.
const allowedHosts = new Set([
  `127.0.0.1:${cfg.port}`,
  `localhost:${cfg.port}`,
  `[::1]:${cfg.port}`,
  "127.0.0.1",
  "localhost",
  "[::1]",
]);
const allowedOrigins = new Set([
  `http://127.0.0.1:${cfg.port}`,
  `http://localhost:${cfg.port}`,
  `http://[::1]:${cfg.port}`,
]);

const CSP =
  "default-src 'self'; img-src 'self' data:; media-src 'self'; frame-src 'self'; " +
  "style-src 'self' 'unsafe-inline'; " +
  "script-src 'self'; script-src-attr 'none'; connect-src 'self'; font-src 'self'; object-src 'none'; " +
  "base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

app.addHook("onRequest", async (req, reply) => {
  const host = String(req.headers.host ?? "").toLowerCase();
  if (!allowedHosts.has(host)) {
    return reply.code(403).send({ error: { message: "host não permitido" } });
  }
  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const origin = req.headers.origin;
    const site = req.headers["sec-fetch-site"];
    if (origin !== undefined && !allowedOrigins.has(String(origin).toLowerCase())) {
      return reply.code(403).send({ error: { message: "origem não permitida" } });
    }
    // a browser that says cross-site is rejected even when it omits Origin; a CLI client
    // sends neither header and stays allowed
    if (typeof site === "string" && site !== "same-origin" && site !== "none") {
      return reply.code(403).send({ error: { message: "origem não permitida" } });
    }
  }
});

// fast-querystring turns repeated keys (?path=a&path=b) into arrays; every route expects
// a single string, so flatten once here instead of crashing with TypeError on .trim()
app.addHook("preHandler", async (req) => {
  const query = req.query as Record<string, unknown> | undefined;
  if (!query) return;
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) query[key] = value[0];
  }
});

app.addHook("onSend", async (_req, reply, payload) => {
  reply.header("x-content-type-options", "nosniff");
  reply.header("x-frame-options", "DENY");
  reply.header("referrer-policy", "no-referrer");
  reply.header("cross-origin-opener-policy", "same-origin");
  if (reply.getHeader("cross-origin-resource-policy") === undefined) {
    reply.header("cross-origin-resource-policy", "same-origin");
  }
  reply.header("permissions-policy", "camera=(), microphone=(), geolocation=()");
  reply.header("content-security-policy", CSP);
  return payload;
});

// raw octet-stream bodies stay streams: a 5 GB upload never lands in RAM
app.addContentTypeParser("application/octet-stream", (_req, payload, done) => {
  done(null, payload);
});

app.setErrorHandler((err, _req, reply) => {
  let status: number;
  let message: string;
  if (err instanceof PoolError) {
    status = err.status;
    message = err.message;
  } else if (err instanceof DriveError) {
    const rateLimited = /rateLimit|dailyLimit/i.test(err.reason ?? "");
    status = err.status === 404 ? 404 : rateLimited ? 429 : err.status === 401 || err.status === 403 ? 401 : 502;
    message = err.message.slice(0, 300);
  } else {
    const code = (err as { statusCode?: number }).statusCode;
    status = typeof code === "number" ? code : 500;
    if (status < 500) {
      message = err instanceof Error ? err.message : String(err);
    } else if (err instanceof Error && /invalid_grant/.test(err.message)) {
      status = 401;
      message = "conta precisa reconectar (refresh token inválido ou expirado)";
    } else {
      // log fields, never the raw error object: a GaxiosError carries the request config
      // with its Authorization header, and pino would serialize it into daemon.log
      const e = err as { name?: unknown; message?: unknown; code?: unknown };
      app.log.error(
        { name: e.name, message: e.message, code: e.code },
        "erro interno",
      );
      message = "erro interno do daemon (veja o log)";
    }
  }
  reply.status(status).send({ error: { message } });
});

function openBrowser(url: string): void {
  const [cmd, args]: [string, string[]] =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
  // without a listener, a missing opener (headless Linux without xdg-open) would emit an
  // unhandled 'error' and take the daemon down when someone clicks connect
  child.on("error", (err) => {
    app.log.warn({ message: err.message }, "não consegui abrir o navegador");
  });
  child.unref();
}

function htmlPage(title: string, ok: boolean): string {
  // the success page shows the account email: never touch its case. Error messages are
  // sentences, so uppercase only their first letter.
  const shownTitle = ok ? title : title.replace(/^(\p{Ll})/u, (c) => c.toUpperCase());
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>drive-pool</title>
<style>
  body { background:#0e0f12; color:#d7dae0; font:15px/1.5 ui-monospace,Consolas,monospace;
         display:grid; place-items:center; min-height:100vh; margin:0; }
  main { max-width:560px; padding:32px; border:1px solid #23262d; border-radius:12px; }
  h1 { font-size:16px; margin:0 0 12px; color:${ok ? "#7ee081" : "#ff6b6b"}; }
  p { margin:6px 0; color:#9aa0ab; }
</style></head>
<body><main><h1>${ok ? "Conta conectada" : "Falhou"}</h1><p>${shownTitle}</p>
<p>Pode fechar esta janela e voltar ao terminal.</p></main></body></html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;",
  );
}

/** Resolve `?account=email` (or `all`/absent) into an account id. */
function accountFilter(value: string | undefined): number | undefined {
  if (!value || value === "all") return undefined;
  const account = listAccounts(db).find((a) => a.email === value);
  if (!account) throw new PoolError(404, `conta não encontrada: ${value}`);
  return account.id;
}

function driveErrorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

app.get("/health", async () => ({ ok: true }));

// script-loadable ping for splash.html: it runs from file://, where fetch to the
// daemon is cross-origin, but a <script src> is always allowed and onload means the
// server answered. No data, no side effects.
app.get("/ping", async (_req, reply) => {
  reply
    .type("text/javascript")
    .header("cache-control", "no-store")
    // the splash runs from file:// (origin "null") and must be able to load this
    // script; the response carries no data, so cross-origin is safe here
    .header("cross-origin-resource-policy", "cross-origin");
  return "window.__dp_ping = (window.__dp_ping || 0) + 1;";
});

app.get("/status", async () => {
  const accounts = listAccounts(db);
  const files = db
    .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(size),0) AS bytes FROM files WHERE deleted_at IS NULL")
    .get() as { n: number; bytes: number };
  const trash = trashStats(db);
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
    trashCount: trash.count,
    trashBytes: trash.bytes,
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
  // the URL carries code/state and the page shows the account email: never cache it
  reply.header("cache-control", "no-store");
  const q = req.query as Record<string, string>;
  if (q.error) return htmlPage(escapeHtml(`Autorização negada: ${q.error}`), false);
  if (!q.code || !q.state) return htmlPage("Callback sem code/state", false);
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
  if (!Number.isInteger(id) || id <= 0) throw new PoolError(400, "id de conta inválido");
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
  db.prepare("DELETE FROM settings WHERE key = ?").run(`sync_token:${id}`);
  removeAccount(db, id);
  oauth.invalidate(id);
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
  // one lookup table instead of getAccount() per row: a 5k-file pool was 5k extra queries
  const emails = new Map(listAccounts(db).map((a) => [a.id, a.email]));
  return listFiles(db, prefix).map((f) => ({
    path: f.virtual_path,
    size: f.size,
    mime: f.mime,
    version: f.version,
    account: emails.get(f.account_id) ?? `#${f.account_id}`,
    driveFileId: f.drive_file_id,
    createdAt: f.created_at,
    modifiedAt: f.mtime ?? f.created_at,
  }));
});

app.get("/files/duplicates", async (req) => {
  const q = req.query as Record<string, string>;
  const raw = Number(q.limit ?? 100);
  const limit = Number.isFinite(raw) ? Math.min(500, Math.max(1, Math.trunc(raw))) : 100;
  return listDuplicates(db, limit);
});

app.get("/files/largest", async (req) => {
  const q = req.query as Record<string, string>;
  const accountId = accountFilter(q.account);
  const raw = Number(q.limit ?? 100);
  const limit = Number.isFinite(raw) ? Math.min(500, Math.max(1, Math.trunc(raw))) : 100;
  return listLargest(db, accountId, limit).map((f) => ({
    id: f.id,
    path: f.virtual_path,
    size: f.size,
    mime: f.mime,
    version: f.version,
    account: f.account_email,
    driveFileId: f.drive_file_id,
    createdAt: f.created_at,
    modifiedAt: f.mtime ?? f.created_at,
  }));
});

app.put("/files", async (req, reply) => {
  const q = req.query as Record<string, string>;
  const virtualPath = normalizePath(q.path ?? "");
  const name = basenameOf(virtualPath);
  if (!name) throw new PoolError(400, "o path precisa incluir um nome de arquivo");
  const body = req.body as Readable | undefined;
  if (!body || typeof (body as unknown as AsyncIterable<Buffer>)[Symbol.asyncIterator] !== "function") {
    throw new PoolError(400, "corpo bruto ausente; envie application/octet-stream");
  }

  const mimeRaw = String(req.headers["x-file-mime"] ?? "application/octet-stream").trim().toLowerCase();
  const mime = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(mimeRaw)
    ? mimeRaw
    : "application/octet-stream";

  const tmp = join(cfg.dataDir, "tmp", `${Date.now()}-${randomBytes(8).toString("hex")}.part`);
  try {
    const hash = createHash("sha256");
    let size = 0;
    // the raw stream parser bypasses Fastify's bodyLimit, so the disk is guarded here:
    // never write past what is actually free (minus a reserve for the DB, logs and OS)
    const fsStats = await statfs(cfg.dataDir).catch(() => null);
    const free = fsStats ? Number(fsStats.bavail) * Number(fsStats.bsize) : null;
    const cap =
      free === null ? 5 * 1024 ** 4 : Math.min(5 * 1024 ** 4, Math.max(0, free - 2 * 1024 ** 3));
    const fh = await open(tmp, "w");
    try {
      for await (const chunk of body as unknown as AsyncIterable<Buffer | string>) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (size + buf.length > cap) {
          throw new PoolError(
            507,
            free === null
              ? "arquivo maior que o limite do Drive (5 TB)"
              : "sem espaço em disco para terminar o upload",
          );
        }
        hash.update(buf);
        await fh.write(buf);
        size += buf.length;
      }
    } finally {
      await fh.close();
    }

    const tried = new Set<number>();
    let placed: { account: AccountRow; token: string; driveId: string } | null = null;
    let quotaRefusal: DriveError | null = null;
    // the local quota cache can be stale (Gmail/Photos grow, or Google disagrees): if Drive
    // answers storageQuotaExceeded, refresh that account and let placement pick the next one
    for (let attempt = 0; attempt < 8 && !placed; attempt++) {
      let target;
      try {
        target = await placement.pick(size, virtualPath, tried);
      } catch (err) {
        if (quotaRefusal) {
          throw new PoolError(
            507,
            `o Google recusou por falta de espaço: ${quotaRefusal.message.slice(0, 200)}`,
          );
        }
        throw err;
      }
      tried.add(target.account.id);
      const token = await oauth.accessTokenFor(target.account);
      try {
        const driveId =
          size === 0
            ? (await createEmptyFile(token, name, mime)).id
            : (await uploadResumable(token, { filePath: tmp, name, mime, size })).id;
        placed = { account: target.account, token, driveId };
      } catch (err) {
        const hardQuota =
          err instanceof DriveError &&
          (err.reason === "storageQuotaExceeded" ||
            err.reason === "teamDriveFileLimitExceeded" ||
            /storageQuotaExceeded/.test(err.message));
        if (!hardQuota) throw err;
        quotaRefusal = err;
        try {
          await quota.refresh(target.account, true);
        } catch {
          // quota oracle may also be rate-limited; the exclusion set still moves us on
        }
      }
    }
    if (!placed) {
      throw new PoolError(507, "nenhuma conta com espaço aceitou o upload");
    }
    const targetAccount = placed.account;
    const driveId = placed.driveId;

    const previous = latestFile(db, virtualPath);
    const version = nextVersion(db, virtualPath);
    const row = insertFile(db, {
      virtualPath,
      accountId: targetAccount.id,
      driveFileId: driveId,
      size,
      sha256: hash.digest("hex"),
      mime,
      version,
      // the Drive side has no matching folder tree (the namespace is virtual), so sync
      // must not relocate this row to whatever path Drive reports
      pathLocked: true,
    });
    if (previous) {
      markDeleted(db, previous.id, "version");
      try {
        const prevAccount = getAccount(db, previous.account_id);
        if (prevAccount) await trashFile(await oauth.accessTokenFor(prevAccount), previous.drive_file_id);
      } catch {
        // the index already points at the new version; a failed trash is logged by Drive only
      }
    }
    quota.credit(targetAccount.id, size);
    logOp(db, "put", { virtualPath, size }, { account: targetAccount.email, driveId, version });
    reply.status(201);
    return {
      virtualPath,
      account: targetAccount.email,
      driveFileId: driveId,
      size,
      sha256: row.sha256,
      version,
    };
  } finally {
    await rm(tmp, { force: true });
  }
});

app.post("/files/move", async (req) => {
  const body = (req.body ?? {}) as { from?: string; to?: string };
  const from = normalizePath(body.from ?? "");
  const to = normalizePath(body.to ?? "");
  const row = renameFile(db, from, to);
  logOp(db, "move", { from, to }, { id: row.id });
  return { from, to: row.virtual_path, version: row.version };
});

// ---------- streaming (download / inline preview) ----------

const EXT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  avif: "image/avif",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  ogv: "video/ogg",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  flac: "audio/flac",
  aac: "audio/aac",
  txt: "text/plain",
  md: "text/plain",
  log: "text/plain",
  csv: "text/plain",
  json: "text/plain",
  xml: "text/plain",
  js: "text/plain",
  ts: "text/plain",
  tsx: "text/plain",
  jsx: "text/plain",
  css: "text/plain",
  html: "text/plain",
  htm: "text/plain",
  yml: "text/plain",
  yaml: "text/plain",
  ini: "text/plain",
  toml: "text/plain",
  sql: "text/plain",
  py: "text/plain",
  rs: "text/plain",
  go: "text/plain",
  c: "text/plain",
  cpp: "text/plain",
  h: "text/plain",
  sh: "text/plain",
  luau: "text/plain",
  lua: "text/plain",
};

/**
 * Content-Type to use for inline preview, or null when the file must stay a download.
 * Text-ish types are always served as text/plain so an uploaded HTML/JS file renders as
 * source, never as a document on the daemon origin.
 */
function previewMimeFor(virtualPath: string, mime: string | null): string | null {
  const lower = (mime ?? "").toLowerCase();
  const ext = virtualPath.includes(".")
    ? virtualPath.slice(virtualPath.lastIndexOf(".") + 1).toLowerCase()
    : "";
  if (ext === "svg" || lower === "image/svg+xml") return "image/svg+xml";
  if (
    lower.startsWith("text/") ||
    lower === "application/json" ||
    lower === "application/xml" ||
    lower === "application/javascript"
  ) {
    return "text/plain; charset=utf-8";
  }
  if (lower === "application/pdf") return "application/pdf";
  if (lower.startsWith("image/") || lower.startsWith("video/") || lower.startsWith("audio/")) {
    return lower;
  }
  return EXT_MIME[ext] ?? null;
}

function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | "invalid" | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return "invalid";
  let start: number;
  let end: number;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (!Number.isFinite(suffix) || suffix <= 0 || size <= 0) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Number(m[2]);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
    return "invalid";
  }
  return { start, end: Math.min(end, size - 1) };
}

/** RFC 5987 attr-char encoding: encodeURIComponent leaves ' ( ) * raw, which break filename*. */
function rfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

// The route handler's reply is typed against the h2 secure server, so a concrete
// FastifyReply (RawServerDefault) parameter rejects it. Generic over the raw server.
async function serveStream<S extends import("node:http").Server>(
  req: { method?: string; headers: Record<string, string | string[] | undefined> },
  reply: import("fastify").FastifyReply<import("fastify").RouteGenericInterface, S>,
  row: FileRow,
  account: AccountRow,
  opts: { inline: boolean; previewMime?: string },
): Promise<void> {
  const size = Number(row.size) || 0;
  const rawRange = typeof req.headers.range === "string" ? req.headers.range : undefined;
  const range = parseRange(rawRange, size);
  if (range === "invalid") {
    reply.code(416).header("content-range", `bytes */${size}`);
    reply.send({ error: { message: "range inválido" } });
    return;
  }
  const fileName = basenameOf(row.virtual_path) || "arquivo";
  const inlineMime = opts.inline ? (opts.previewMime ?? "application/octet-stream") : null;

  const baseHeaders = (contentType: string): Record<string, string> => {
    const headers: Record<string, string> = {
      "content-type": contentType,
      "content-disposition": `${opts.inline ? "inline" : "attachment"}; filename*=UTF-8''${rfc5987(fileName)}`,
      "x-content-type-options": "nosniff",
      "accept-ranges": "bytes",
      "cache-control": opts.inline ? "private, max-age=0, must-revalidate" : "no-store",
      // streamed responses bypass onSend, so the isolation headers are repeated here
      "cross-origin-resource-policy": "same-origin",
      "referrer-policy": "no-referrer",
      "x-frame-options": "SAMEORIGIN",
      "x-pool-account": account.email.replace(/[^\x20-\x7e]/g, "?"),
    };
    // PDF gets no sandbox directive (Chrome's viewer refuses to load under it); every
    // streamed reply, PDF included, still refuses to be framed by another origin
    headers["content-security-policy"] =
      contentType === "application/pdf"
        ? "frame-ancestors 'self'"
        : "sandbox; frame-ancestors 'self'";
    return headers;
  };

  if (req.method === "HEAD") {
    // index metadata is enough: a HEAD must not cost a whole Drive GET
    const headers = baseHeaders(inlineMime ?? row.mime ?? "application/octet-stream");
    if (range) {
      headers["content-range"] = `bytes ${range.start}-${range.end}/${size}`;
      headers["content-length"] = String(range.end - range.start + 1);
    } else if (size > 0) {
      headers["content-length"] = String(size);
    }
    reply.hijack();
    reply.raw.writeHead(range ? 206 : 200, headers);
    reply.raw.end();
    return;
  }

  const token = await oauth.accessTokenFor(account);
  const dl = await openDownload(
    token,
    row.drive_file_id,
    range ? `bytes=${range.start}-${range.end}` : undefined,
  );
  const partial = dl.status === 206;
  const headers = baseHeaders(
    inlineMime ?? row.mime ?? dl.mime ?? "application/octet-stream",
  );

  let contentLength: number | null = null;
  if (partial) {
    contentLength = dl.contentLength ?? (range ? range.end - range.start + 1 : null);
    if (dl.contentRange) headers["content-range"] = dl.contentRange;
    else if (range) headers["content-range"] = `bytes ${range.start}-${range.end}/${size}`;
  } else if (size > 0) {
    contentLength = size;
  }
  if (contentLength !== null) headers["content-length"] = String(contentLength);

  reply.hijack();
  reply.raw.writeHead(partial ? 206 : 200, headers);

  const reader = dl.stream.getReader();
  if (req.method === "HEAD") {
    void reader.cancel().catch(() => undefined);
    reply.raw.end();
    return;
  }
  let clientGone = false;
  const onClose = () => {
    clientGone = true;
    void reader.cancel().catch(() => undefined);
  };
  reply.raw.on("close", onClose);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || clientGone) break;
      if (!reply.raw.write(value)) {
        // race drain against close: an aborted client never emits drain, and awaiting
        // it forever would leak this handler (and the Drive stream) per disconnect
        await new Promise<void>((resolve) => {
          const done = () => {
            reply.raw.off("drain", done);
            reply.raw.off("close", done);
            resolve();
          };
          reply.raw.once("drain", done);
          reply.raw.once("close", done);
        });
      }
    }
  } catch {
    // client aborted or Drive dropped mid-stream; nothing sensible left to send
  } finally {
    reply.raw.off("close", onClose);
    void reader.cancel().catch(() => undefined);
    if (!reply.raw.writableEnded) reply.raw.end();
  }
}

app.get("/files/download", async (req, reply) => {
  const q = req.query as Record<string, string>;
  const virtualPath = normalizePath(q.path ?? "");
  const row = latestFile(db, virtualPath);
  if (!row) throw new PoolError(404, `não existe no pool: ${virtualPath}`);
  const account = getAccount(db, row.account_id);
  if (!account) throw new PoolError(410, "conta do arquivo foi removida do pool");
  await serveStream(req, reply, row, account, { inline: false });
});

app.get("/files/preview", async (req, reply) => {
  const q = req.query as Record<string, string>;
  const virtualPath = normalizePath(q.path ?? "");
  const row = latestFile(db, virtualPath);
  if (!row) throw new PoolError(404, `não existe no pool: ${virtualPath}`);
  const account = getAccount(db, row.account_id);
  if (!account) throw new PoolError(410, "conta do arquivo foi removida do pool");
  const previewMime = previewMimeFor(row.virtual_path, row.mime);
  if (!previewMime) {
    throw new PoolError(415, "este tipo de arquivo não tem preview inline; use o download");
  }
  await serveStream(req, reply, row, account, { inline: true, previewMime });
});

// ---------- thumbnails ----------

const thumbCache = new Map<string, { at: number; data: Uint8Array | null; mime: string }>();
const THUMB_TTL_MS = 60 * 60_000;
const THUMB_NEG_TTL_MS = 5 * 60_000;
const THUMB_MAX = 600;
// entries alone are not enough: 600 full-size images would pin gigabytes in RAM
const THUMB_MAX_BYTES = 64 * 1024 * 1024;
const THUMB_MAX_ENTRY = 8 * 1024 * 1024;
let thumbBytes = 0;

function rememberThumb(key: string, data: Uint8Array | null, mime: string): void {
  const prev = thumbCache.get(key);
  if (prev) {
    thumbBytes -= prev.data?.byteLength ?? 0;
    thumbCache.delete(key);
  }
  const bytes = data?.byteLength ?? 0;
  if (bytes > THUMB_MAX_ENTRY) return; // that is the original file, not a thumbnail
  while (thumbCache.size >= THUMB_MAX || thumbBytes + bytes > THUMB_MAX_BYTES) {
    const oldest = thumbCache.keys().next().value;
    if (oldest === undefined) break;
    thumbBytes -= thumbCache.get(oldest)?.data?.byteLength ?? 0;
    thumbCache.delete(oldest);
  }
  thumbCache.set(key, { at: Date.now(), data, mime });
  thumbBytes += bytes;
}

// only raster images may be served from /files/thumb: an SVG (or anything else
// active) would render as a document on the daemon origin
const RASTER_MIME = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp"]);

app.get("/files/thumb", async (req, reply) => {
  const q = req.query as Record<string, string>;
  const virtualPath = normalizePath(q.path ?? "");
  const rawSize = Number(q.size ?? 256);
  const clamped = Number.isFinite(rawSize) ? Math.min(1024, Math.max(48, Math.trunc(rawSize))) : 256;
  // quantize: six sizes instead of a thousand keep the cache from multiplying work
  const size = clamped <= 128 ? 128 : clamped <= 256 ? 256 : clamped <= 512 ? 512 : 1024;
  const row = latestFile(db, virtualPath);
  if (!row) throw new PoolError(404, `não existe no pool: ${virtualPath}`);

  const key = `${row.account_id}:${row.drive_file_id}:${size}`;
  const hit = thumbCache.get(key);
  if (hit && Date.now() - hit.at < (hit.data ? THUMB_TTL_MS : THUMB_NEG_TTL_MS)) {
    if (!hit.data) {
      reply.code(404);
      return { error: { message: "sem miniatura" } };
    }
    reply.header("content-type", hit.mime).header("cache-control", "private, max-age=1800");
    return reply.send(Buffer.from(hit.data));
  }

  const account = getAccount(db, row.account_id);
  if (!account) throw new PoolError(410, "conta do arquivo foi removida do pool");
  let result: { data: Uint8Array; mime: string } | null = null;
  try {
    result = await fetchThumbnail(await oauth.accessTokenFor(account), row.drive_file_id, size);
  } catch (err) {
    // a thumbnail is a nicety: a Drive hiccup should show the type icon, not a 500
    req.log.warn({ err }, "thumb falhou");
  }
  if (result && !RASTER_MIME.has(result.mime)) result = null;
  if (!result) {
    rememberThumb(key, null, "");
    reply.code(404);
    return { error: { message: "sem miniatura" } };
  }
  rememberThumb(key, result.data, result.mime);
  reply.header("content-type", result.mime).header("cache-control", "private, max-age=1800");
  return reply.send(Buffer.from(result.data));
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
        throw new PoolError(
          502,
          `não consegui mover para a lixeira do Drive de ${account.email}: ${driveErrorText(err)} (force=1 tira só do índice)`,
        );
      }
    }
  }
  markDeleted(db, row.id, "pool");
  logOp(db, "trash", { virtualPath }, { account: account?.email ?? null, version: row.version });
  return { removed: virtualPath, version: row.version };
});

// ---------- trash ----------

app.get("/trash", async (req) => {
  const q = req.query as Record<string, string>;
  const accountId = accountFilter(q.account);
  return listTrash(db, accountId).map((f) => ({
    id: f.id,
    path: f.virtual_path,
    size: f.size,
    mime: f.mime,
    version: f.version,
    account: f.account_email,
    driveFileId: f.drive_file_id,
    deletedAt: f.deleted_at,
    source: f.trash_source,
  }));
});

function findTrashRow(input: { id?: number; path?: string }) {
  let row = undefined as ReturnType<typeof getFileRow>;
  if (typeof input.id === "number" && Number.isInteger(input.id)) {
    row = getFileRow(db, input.id);
  } else if (input.path) {
    const p = normalizePath(input.path);
    row = db
      .prepare(
        "SELECT * FROM files WHERE virtual_path = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC, id DESC LIMIT 1",
      )
      .get(p) as unknown as ReturnType<typeof getFileRow>;
  } else {
    throw new PoolError(400, "informe id ou path");
  }
  if (!row || row.deleted_at === null) throw new PoolError(404, "arquivo não está na lixeira");
  return row;
}

app.post("/trash/restore", async (req) => {
  const body = (req.body ?? {}) as { id?: number; path?: string; force?: boolean };
  const row = findTrashRow(body);
  const account = getAccount(db, row.account_id);
  let warning: string | undefined;
  if (account) {
    try {
      await setTrashed(await oauth.accessTokenFor(account), row.drive_file_id, false);
    } catch (err) {
      const gone = err instanceof DriveError && err.status === 404;
      if (!body.force) {
        throw new PoolError(
          502,
          gone
            ? `o arquivo não existe mais no Drive de ${account.email} (foi excluído de vez lá); use force para restaurar só no índice`
            : `não consegui restaurar no Drive de ${account.email}: ${driveErrorText(err)} (force=1 restaura só no índice)`,
        );
      }
      warning = gone
        ? "restaurado só no índice: o arquivo não existe mais no Drive"
        : `restaurado só no índice: falha no Drive (${driveErrorText(err).slice(0, 160)})`;
    }
  } else {
    warning = "conta do arquivo não existe mais; restaurado só no índice";
  }
  const target = freePath(db, row.virtual_path, row.id);
  restoreRow(db, row.id, target);
  logOp(db, "restore", { id: row.id }, { path: target, warning: warning ?? null });
  return {
    restored: target,
    originalPath: row.virtual_path,
    renamed: target !== row.virtual_path,
    warning: warning ?? null,
  };
});

app.post("/trash/purge", async (req) => {
  const body = (req.body ?? {}) as { id?: number; path?: string; force?: boolean };
  const row = findTrashRow(body);
  const account = getAccount(db, row.account_id);
  if (account) {
    try {
      await deletePermanently(await oauth.accessTokenFor(account), row.drive_file_id);
    } catch (err) {
      if (!body.force) {
        throw new PoolError(
          502,
          `não consegui excluir de vez no Drive de ${account.email}: ${driveErrorText(err)} (force=1 tira só do índice)`,
        );
      }
    }
  }
  purgeRow(db, row.id);
  logOp(db, "purge", { id: row.id }, { path: row.virtual_path });
  return { purged: row.virtual_path, id: row.id };
});

app.delete("/trash", async (req) => {
  const q = req.query as Record<string, string>;
  const accountId = accountFilter(q.account);
  const rows = listTrash(db, accountId);
  const failures: { path: string; error: string }[] = [];
  let purged = 0;

  // bounded concurrency: emptying a large trash should not take forever nor hammer the API
  let cursor = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = cursor++;
      if (index >= rows.length) return;
      const row = rows[index];
      const account = getAccount(db, row.account_id);
      try {
        if (account) {
          await deletePermanently(await oauth.accessTokenFor(account), row.drive_file_id);
        }
        purgeRow(db, row.id);
        purged++;
      } catch (err) {
        failures.push({ path: row.virtual_path, error: driveErrorText(err).slice(0, 200) });
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  logOp(db, "empty_trash", { account: q.account ?? "all" }, { purged, failed: failures.length });
  return { purged, failed: failures.length, failures: failures.slice(0, 25) };
});

// ---------- folders ----------

app.get("/folders", async () => ({
  folders: listFolders(db).map((f) => ({ path: f.virtual_path, createdAt: f.created_at })),
}));

app.post("/folders", async (req) => {
  const body = (req.body ?? {}) as { path?: string };
  const path = normalizePath(body.path ?? "");
  const row = createFolder(db, path);
  logOp(db, "mkdir", { path }, { ok: true });
  return { path: row.virtual_path };
});

app.delete("/folders", async (req) => {
  const q = req.query as Record<string, string>;
  const path = normalizePath(q.path ?? "");
  deleteFolder(db, path);
  logOp(db, "rmdir", { path }, { ok: true });
  return { removed: path };
});

app.post("/folders/rename", async (req) => {
  const body = (req.body ?? {}) as { from?: string; to?: string };
  const from = normalizePath(body.from ?? "");
  const to = normalizePath(body.to ?? "");
  const result = renameFolder(db, from, to);
  logOp(db, "move_folder", { from, to }, result);
  return { from, to, files: result.files };
});

const webRoot = join(process.cwd(), "web", "dist");
if (existsSync(webRoot)) {
  await app.register(fastifyStatic, { root: webRoot, prefix: "/", dotfiles: "deny" });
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
