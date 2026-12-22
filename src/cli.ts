// language: TypeScript, file: src/cli.ts
// *Thin HTTP client for the daemon (`npm run serve` first). Fetch with a Readable body
//  needs duplex: "half" or Node throws before the request even starts.*
import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, extname, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { formatBytes, quotaBar } from "./util.ts";

const BASE = process.env.POOL_URL ?? "http://127.0.0.1:7331";

interface AccountView {
  id: number;
  email: string;
  displayName: string | null;
  status: string;
  quota: { limit: number; used: number; free: number };
  files: { count: number; bytes: number };
}

interface FileView {
  path: string;
  size: number;
  mime: string | null;
  version: number;
  account: string;
  driveFileId: string;
  createdAt: number;
  modifiedAt?: number;
}

interface TrashView {
  id: number;
  path: string;
  size: number;
  account: string;
  deletedAt: number;
  source: string | null;
}

const MIME: Record<string, string> = {
  ".mkv": "video/x-matroska",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".txt": "text/plain",
  ".json": "application/json",
  ".md": "text/markdown",
};

function fail(message: string): never {
  console.error(`erro: ${message}`);
  process.exit(1);
}

async function api(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`${BASE}${path}`, init).catch(() =>
    fail(`daemon offline em ${BASE} — rode \`npm run serve\` num terminal separado`),
  );
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch {
      // non-JSON error body: keep the status line
    }
    fail(message);
  }
  return res;
}

function jsonBody(method: string, payload: unknown): RequestInit {
  return {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  };
}

function fmtDate(ms: number): string {
  return new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

const USAGE = `poolctl (drive-pool) — daemon: npm run serve

  connect                        conecta uma conta Google (abre o navegador)
  accounts [--fresh]             lista contas com quota
  quota                          alias de accounts --fresh
  ls [prefixo]                   lista o namespace unificado
  put <arquivo-local> [path]      sobe um arquivo (default: /<nome>)
  get <path> [-o destino]         baixa um arquivo do pool
  rm <path> [--force]            move um arquivo para a lixeira (--force só no índice)
  mv <origem> <destino>          renomeia/move um arquivo no namespace virtual
  mkdir <pasta>                  cria uma pasta virtual (mesmo vazia)
  largest [--account email] [n]  maiores arquivos do pool (default 50)
  duplicates [n]                 grupos de arquivos com o mesmo conteúdo (sha256)
  trash [--account email]        lista a lixeira
  restore <path> [--force]       restaura da lixeira (--force só no índice)
  purge <path> [--force]         exclui de vez da lixeira e do Drive
  empty-trash [--account email]  esvazia a lixeira de vez
  disconnect <email> [--force]    desconecta uma conta
  settings [chave valor]         lê/grava configurações (placementPolicy, reserveMb, autoUpdate)
  sync [--full] [--account email] importa o que já está nos Drives conectados
  status                         estado do daemon
`;

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);

  switch (cmd) {
    case "connect": {
      const res = await api("/accounts/connect", { method: "POST" });
      const body = (await res.json()) as { url: string };
      console.log("navegador aberto. se não abriu, cole o link:");
      console.log(body.url);
      console.log("autorize a conta no Google; o callback termina o fluxo sozinho.");
      break;
    }

    case "accounts":
    case "quota": {
      const fresh = cmd === "quota" || rest.includes("--fresh");
      const res = await api(`/accounts${fresh ? "?fresh=1" : ""}`);
      const rows = (await res.json()) as AccountView[];
      if (rows.length === 0) {
        console.log("nenhuma conta conectada. rode: npm run cli -- connect");
        break;
      }
      console.log("id  conta                          status   usado          limite         barra");
      for (const a of rows) {
        console.log(
          `${String(a.id).padEnd(4)}${a.email.padEnd(31)}${a.status.padEnd(9)}` +
            `${formatBytes(a.quota.used).padEnd(15)}${formatBytes(a.quota.limit).padEnd(15)}` +
            `${quotaBar(a.quota.used, a.quota.limit)}`,
        );
      }
      const totalLimit = rows.reduce((s, a) => s + a.quota.limit, 0);
      const totalUsed = rows.reduce((s, a) => s + a.quota.used, 0);
      console.log(`\ntotal: ${formatBytes(totalUsed)} de ${formatBytes(totalLimit)} usados`);
      break;
    }

    case "ls": {
      const prefix = rest[0] ?? "/";
      const res = await api(`/files?prefix=${encodeURIComponent(prefix)}`);
      const rows = (await res.json()) as FileView[];
      const fRes = await api("/folders");
      const folders = ((await fRes.json()) as { folders: { path: string }[] }).folders;
      const base = prefix === "/" ? "/" : prefix.replace(/\/+$/, "") + "/";
      const seen = new Set<string>();
      for (const folder of folders) {
        if (!folder.path.startsWith(base)) continue;
        const seg = folder.path.slice(base.length).split("/")[0];
        if (!seg || seen.has(seg)) continue;
        seen.add(seg);
        console.log(`${"".padStart(9)}  dir   ${"".padEnd(28)}  ${base}${seg}/`);
      }
      if (rows.length === 0 && seen.size === 0) {
        console.log("vazio");
        break;
      }
      for (const f of rows) {
        console.log(
          `${formatBytes(f.size).padStart(9)}  v${f.version}  ${f.account.padEnd(28)}  ${f.path}`,
        );
      }
      break;
    }

    case "put": {
      const local = rest[0];
      if (!local) fail("uso: put <arquivo-local> [path-no-pool]");
      const abs = resolve(local);
      const st = await stat(abs).catch(() => fail(`não encontrei ${abs}`));
      const virtual = rest[1] ?? "/" + basename(abs);
      const mime = MIME[extname(abs).toLowerCase()] ?? "application/octet-stream";
      const res = await api(`/files?path=${encodeURIComponent(virtual)}`, {
        method: "PUT",
        headers: { "content-type": "application/octet-stream", "x-file-mime": mime },
        body: createReadStream(abs) as unknown as BodyInit,
        duplex: "half",
      } as RequestInit & { duplex: "half" });
      const body = (await res.json()) as {
        virtualPath: string;
        account: string;
        size: number;
        sha256: string;
        version: number;
      };
      console.log(`ok: ${body.virtualPath} (${formatBytes(body.size)}, v${body.version}) → conta ${body.account}`);
      console.log(`sha256: ${body.sha256}`);
      break;
    }

    case "get": {
      const virtual = rest[0];
      if (!virtual) fail("uso: get <path-no-pool> [-o destino]");
      const outIdx = rest.indexOf("-o");
      if (outIdx >= 0 && !rest[outIdx + 1]) fail("uso: get <path-no-pool> [-o destino]");
      const dest = outIdx >= 0 ? resolve(rest[outIdx + 1]) : resolve(basename(virtual));
      const res = await api(`/files/download?path=${encodeURIComponent(virtual)}`);
      if (!res.body) fail("resposta sem corpo");
      await pipeline(Readable.fromWeb(res.body as never), createWriteStream(dest));
      console.log(`ok: ${virtual} → ${dest}`);
      break;
    }

    case "rm": {
      const virtual = rest[0];
      if (!virtual) fail("uso: rm <path-no-pool> [--force]");
      const force = rest.includes("--force") ? "&force=1" : "";
      const res = await api(`/files?path=${encodeURIComponent(virtual)}${force}`, { method: "DELETE" });
      const body = (await res.json()) as { removed: string; version: number };
      console.log(`na lixeira: ${body.removed} (v${body.version})`);
      break;
    }

    case "mv": {
      const [from, to] = rest;
      if (!from || !to) fail("uso: mv <origem> <destino>");
      const res = await api("/files/move", jsonBody("POST", { from, to }));
      const body = (await res.json()) as { from: string; to: string };
      console.log(`movido: ${body.from} → ${body.to}`);
      break;
    }

    case "mkdir": {
      const path = rest[0];
      if (!path) fail("uso: mkdir <pasta>");
      const res = await api("/folders", jsonBody("POST", { path }));
      const body = (await res.json()) as { path: string };
      console.log(`pasta criada: ${body.path}`);
      break;
    }

    case "largest": {
      const accIdx = rest.indexOf("--account");
      const account = accIdx >= 0 ? rest[accIdx + 1] : undefined;
      const positional = rest.filter((r, i) => !r.startsWith("--") && i !== accIdx + 1);
      const limit = Number(positional[0] ?? 50) || 50;
      const qs = new URLSearchParams({ limit: String(limit) });
      if (account) qs.set("account", account);
      const res = await api(`/files/largest?${qs.toString()}`);
      const rows = (await res.json()) as FileView[];
      if (rows.length === 0) {
        console.log("vazio");
        break;
      }
      for (const f of rows) {
        console.log(
          `${formatBytes(f.size).padStart(9)}  ${f.account.padEnd(28)}  ${f.path}`,
        );
      }
      break;
    }

    case "duplicates": {
      const limit = Number(rest[0] ?? 100) || 100;
      const res = await api(`/files/duplicates?limit=${limit}`);
      const groups = (await res.json()) as {
        sha256: string;
        size: number;
        count: number;
        wasted: number;
        files: { path: string; account: string }[];
      }[];
      if (groups.length === 0) {
        console.log("nenhum duplicado encontrado entre os arquivos enviados pelo pool");
        break;
      }
      let wasted = 0;
      for (const g of groups) {
        wasted += g.wasted;
        console.log(
          `\n${formatBytes(g.size)} cada · ${g.count} cópias · sha256 ${g.sha256.slice(0, 12)}…`,
        );
        for (const f of g.files) console.log(`  ${f.account.padEnd(28)} ${f.path}`);
      }
      console.log(`\ntotal desperdiçado: ${formatBytes(wasted)}`);
      break;
    }

    case "trash": {
      const accIdx = rest.indexOf("--account");
      const account = accIdx >= 0 ? rest[accIdx + 1] : undefined;
      const res = await api(`/trash${account ? `?account=${encodeURIComponent(account)}` : ""}`);
      const rows = (await res.json()) as TrashView[];
      if (rows.length === 0) {
        console.log("lixeira vazia");
        break;
      }
      for (const f of rows) {
        console.log(
          `${formatBytes(f.size).padStart(9)}  ${fmtDate(f.deletedAt).padEnd(18)}  ${f.account.padEnd(28)}  ${f.path}  [${f.source ?? "?"}]`,
        );
      }
      break;
    }

    case "restore": {
      const path = rest[0];
      if (!path) fail("uso: restore <path> [--force]");
      const force = rest.includes("--force");
      const res = await api("/trash/restore", jsonBody("POST", { path, force }));
      const body = (await res.json()) as {
        restored: string;
        originalPath: string;
        renamed: boolean;
        warning: string | null;
      };
      console.log(
        body.renamed
          ? `restaurado como ${body.restored} (o caminho original ${body.originalPath} estava ocupado)`
          : `restaurado: ${body.restored}`,
      );
      if (body.warning) console.log(`aviso: ${body.warning}`);
      break;
    }

    case "purge": {
      const path = rest[0];
      if (!path) fail("uso: purge <path> [--force]");
      const force = rest.includes("--force");
      const res = await api("/trash/purge", jsonBody("POST", { path, force }));
      const body = (await res.json()) as { purged: string };
      console.log(`excluído de vez: ${body.purged}`);
      break;
    }

    case "empty-trash": {
      const accIdx = rest.indexOf("--account");
      const account = accIdx >= 0 ? rest[accIdx + 1] : undefined;
      const res = await api(
        `/trash${account ? `?account=${encodeURIComponent(account)}` : ""}`,
        { method: "DELETE" },
      );
      const body = (await res.json()) as {
        purged: number;
        failed: number;
        failures: { path: string; error: string }[];
      };
      console.log(`lixeira esvaziada: ${body.purged} excluído(s) de vez · ${body.failed} falha(s)`);
      for (const f of body.failures) console.log(`  falhou: ${f.path} — ${f.error}`);
      break;
    }

    case "disconnect": {
      const email = rest[0];
      if (!email) fail("uso: disconnect <email> [--force]");
      const listRes = await api("/accounts");
      const rows = (await listRes.json()) as AccountView[];
      const target = rows.find((r) => r.email === email);
      if (!target) fail(`conta ${email} não está no pool`);
      const force = rest.includes("--force") ? "?confirm=true" : "";
      const res = await api(`/accounts/${target.id}${force}`, { method: "DELETE" });
      const body = (await res.json()) as { removed: string; filesRemoved: number };
      console.log(`desconectada: ${body.removed} (${body.filesRemoved} arquivo(s) saíram do índice)`);
      break;
    }

    case "settings": {
      if (rest.length === 0) {
        const res = await api("/settings");
        console.log(JSON.stringify(await res.json(), null, 2));
        break;
      }
      const [key, value] = rest;
      if (!key || value === undefined) fail("uso: settings [chave valor]  (placementPolicy | reserveMb | autoUpdate)");
      const coerced = key === "reserveMb" ? Number(value) : key === "autoUpdate" ? value === "true" : value;
      const body: Record<string, unknown> = { [key]: coerced };
      const res = await api("/settings", jsonBody("PUT", body));
      console.log(JSON.stringify(await res.json(), null, 2));
      break;
    }

    case "sync": {
      const full = rest.includes("--full");
      const accIdx = rest.indexOf("--account");
      const account = accIdx >= 0 ? rest[accIdx + 1] : undefined;
      const qs = new URLSearchParams();
      if (full) qs.set("full", "1");
      if (account) qs.set("account", account);
      console.log("sincronizando… conta grande demora; isso varre o Drive inteiro");
      const res = await api(`/sync?${qs.toString()}`, jsonBody("POST", {}));
      const reports = (await res.json()) as {
        account: string;
        mode: string;
        scanned: number;
        imported: number;
        updated: number;
        removed: number;
        skipped: number;
      }[];
      for (const r of reports) {
        console.log(
          `${r.account}: ${r.mode} · ${r.scanned} vistos · ${r.imported} importados · ${r.updated} atualizados · ${r.removed} removidos · ${r.skipped} ignorados`,
        );
      }
      break;
    }

    case "status": {
      const res = await api("/status");
      console.log(JSON.stringify(await res.json(), null, 2));
      break;
    }

    default:
      console.log(USAGE);
  }
}

await main();
