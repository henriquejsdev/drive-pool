// language: TypeScript, file: src/updater.ts
// *Updates come from GitHub releases: check the latest tag, download+extract the tarball,
//  swap app files with a backup. User data (db, tokens, .env) is never touched. tar.exe
//  ships with Windows 10+, so no unzip dependency.*
import { spawn } from "node:child_process";
import { createPublicKey, verify as verifySignature } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { appendFile, cp, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Db } from "./db.ts";
import { PoolError } from "./errors.ts";
import { getRaw, setRaw } from "./settings.ts";

const APP_PATHS = [
  "src",
  "web/dist",
  "scripts",
  "docs",
  "package.json",
  "tsconfig.json",
  "README.md",
  "drive-pool.ps1",
  "drive-pool.cmd",
  "drive-pool-stop.cmd",
  "install-shortcut.ps1",
];

export interface UpdateState {
  current: string;
  latest: string | null;
  available: boolean;
  staged: boolean;
  repo: string | null;
  repoUrl: string | null;
  releaseUrl: string | null;
  notes: string | null;
  checkedAt: number | null;
  error?: string;
}

interface GitHubAsset {
  name: string;
  browser_download_url: string;
}

interface GitHubRelease {
  tag_name: string;
  body: string | null;
  html_url: string;
  tarball_url: string;
  assets?: GitHubAsset[];
}

function normalize(tag: string): string {
  return tag.replace(/^v/i, "");
}

/**
 * Ed25519 check: `signatureB64` over `data`, `publicKeyB64` as SPKI DER in base64.
 * Exported so smoke can prove it accepts the real bytes and rejects tampering.
 */
export function verifyRelease(data: Buffer, signatureB64: string, publicKeyB64: string): boolean {
  try {
    const key = createPublicKey({
      key: Buffer.from(publicKeyB64, "base64"),
      format: "der",
      type: "spki",
    });
    const sig = Buffer.from(signatureB64, "base64");
    return sig.length === 64 && verifySignature(null, data, key, sig);
  } catch {
    return false;
  }
}

export function isNewer(candidate: string, current: string): boolean {
  const a = normalize(candidate).split(".").map((n) => Number.parseInt(n, 10) || 0);
  const b = normalize(current).split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

export class Updater {
  readonly #db: Db;
  readonly #root: string;
  readonly #port: number;

  constructor(db: Db, root: string, port: number) {
    this.#db = db;
    this.#root = root;
    this.#port = port;
  }

  async currentVersion(): Promise<string> {
    const pkg = JSON.parse(await readFile(join(this.#root, "package.json"), "utf8")) as {
      version?: string;
    };
    return pkg.version ?? "0.0.0";
  }

  async repoSlug(): Promise<string | null> {
    if (process.env.DRIVE_POOL_UPDATE_REPO) return process.env.DRIVE_POOL_UPDATE_REPO;
    try {
      const pkg = JSON.parse(await readFile(join(this.#root, "package.json"), "utf8")) as {
        repository?: string | { url?: string };
      };
      const raw = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
      if (!raw) return null;
      const m = /github\.com[/:]([^/]+)\/([^/.]+)/.exec(raw);
      return m ? `${m[1]}/${m[2]}` : null;
    } catch {
      return null;
    }
  }

  #headers(): Record<string, string> {
    const headers: Record<string, string> = {
      accept: "application/vnd.github+json",
      "user-agent": "drive-pool",
    };
    const token = process.env.GITHUB_TOKEN;
    if (token) headers.authorization = `Bearer ${token}`;
    return headers;
  }

  async state(): Promise<UpdateState> {
    const current = await this.currentVersion();
    const repo = await this.repoSlug();
    const latest = getRaw(this.#db, "update_latest") || null;
    const checkedAt = Number(getRaw(this.#db, "update_checked_at") ?? 0) || null;
    const available = latest !== null && isNewer(latest, current);
    return {
      current,
      latest,
      available,
      staged: available && getRaw(this.#db, "update_staged") === latest,
      repo,
      repoUrl: repo ? `https://github.com/${repo}` : null,
      releaseUrl: getRaw(this.#db, "update_release_url") ?? null,
      notes: getRaw(this.#db, "update_notes") ?? null,
      checkedAt,
    };
  }

  async #release(repo: string): Promise<GitHubRelease | null> {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: this.#headers(),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new PoolError(502, `GitHub: ${res.status} ${await res.text()}`);
    return (await res.json()) as GitHubRelease;
  }

  async check(): Promise<UpdateState> {
    const repo = await this.repoSlug();
    if (!repo) return { ...(await this.state()), error: "repositório de updates não configurado" };
    setRaw(this.#db, "update_checked_at", String(Date.now()));
    try {
      const release = await this.#release(repo);
      if (!release) {
        setRaw(this.#db, "update_latest", "");
        setRaw(this.#db, "update_staged", "");
        const hint = process.env.GITHUB_TOKEN
          ? "nenhum release publicado ainda"
          : "nenhum release visível (repositório privado precisa de GITHUB_TOKEN)";
        return { ...(await this.state()), error: hint };
      }
      setRaw(this.#db, "update_latest", release.tag_name);
      setRaw(this.#db, "update_release_url", release.html_url);
      setRaw(this.#db, "update_notes", (release.body ?? "").slice(0, 2000));
      if (getRaw(this.#db, "update_staged") !== release.tag_name) {
        setRaw(this.#db, "update_staged", "");
      }
      return this.state();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ...(await this.state()), error: msg };
    }
  }

  async stage(): Promise<UpdateState> {
    const s = await this.state();
    if (!s.available || !s.latest || !s.repo || s.staged) return s;
    const release = await this.#release(s.repo);
    if (!release) return { ...s, error: "release sumiu do GitHub" };

    // fail closed: an update is code execution, so it only ships with a verified signature
    const pubkey = process.env.DRIVE_POOL_UPDATE_PUBKEY?.trim();
    if (!pubkey) {
      throw new PoolError(
        412,
        "DRIVE_POOL_UPDATE_PUBKEY não configurada: atualização não é baixada sem verificação de assinatura",
      );
    }
    const assets = release.assets ?? [];
    const asset = assets.find((a) => /\.tar\.gz$/.test(a.name));
    const sigAsset = asset && assets.find((a) => a.name === `${asset.name}.sig`);
    if (!asset || !sigAsset) {
      throw new PoolError(
        412,
        "release sem tarball assinado (.tar.gz + .sig); publique com npx tsx scripts/release.ts",
      );
    }

    const work = await mkdtemp(join(tmpdir(), "drive-pool-update-"));
    try {
      const tarball = join(work, "release.tar.gz");
      const sigFile = join(work, "release.tar.gz.sig");
      await this.#download(asset.browser_download_url, tarball);
      await this.#download(sigAsset.browser_download_url, sigFile);
      const signature = (await readFile(sigFile, "utf8")).trim();
      const data = await readFile(tarball);
      if (!verifyRelease(data, signature, pubkey)) {
        throw new PoolError(502, "assinatura do release não confere; atualização recusada");
      }
      await this.stageFromTarball(s.latest, tarball);
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => undefined);
    }
    return this.state();
  }

  async #download(url: string, dest: string): Promise<void> {
    const res = await fetch(url, { headers: this.#headers(), redirect: "follow" });
    if (!res.ok || !res.body) throw new PoolError(502, `download do release: ${res.status}`);
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(dest));
  }

  // separated from stage() so tests can feed a local tarball without GitHub
  async stageFromTarball(version: string, tarball: string): Promise<void> {
    const out = await mkdtemp(join(tmpdir(), "drive-pool-extract-"));
    await this.#tar(tarball, out);
    const entries = (await readdir(out)).filter((e) => !e.startsWith("."));
    if (entries.length !== 1) {
      throw new PoolError(502, "release com mais de uma raiz; tarball inesperado");
    }
    const stageRoot = join(out, entries[0]);
    if (!existsSync(join(stageRoot, "package.json"))) {
      throw new PoolError(502, "release sem package.json na raiz; tarball inesperado");
    }
    const pkg = JSON.parse(await readFile(join(stageRoot, "package.json"), "utf8")) as {
      version?: string;
    };
    if (normalize(String(pkg.version ?? "")) !== normalize(version)) {
      throw new PoolError(
        502,
        `release ${version} contém a versão ${pkg.version ?? "?"}; recusado`,
      );
    }
    setRaw(this.#db, "update_staged", version);
    setRaw(this.#db, "update_stage_dir", stageRoot);
  }

  async apply(): Promise<{ ok: boolean; restarting: boolean; from: string; to: string }> {
    const s = await this.state();
    if (!s.staged || !s.latest) {
      throw new PoolError(409, "nenhuma atualização baixada; verifique e baixe antes");
    }
    const stageRoot = getRaw(this.#db, "update_stage_dir");
    if (!stageRoot || !existsSync(stageRoot)) {
      setRaw(this.#db, "update_staged", "");
      throw new PoolError(409, "os arquivos baixados sumiram do disco; baixe de novo");
    }

    const backup = join(this.#root, ".backup", s.current);
    let depsChanged = false;
    const pkgPath = join(this.#root, "package.json");
    const oldPkg = existsSync(pkgPath) ? await readFile(pkgPath, "utf8") : null;
    for (const rel of APP_PATHS) {
      const from = join(stageRoot, rel);
      if (!existsSync(from)) continue;
      const to = join(this.#root, rel);
      if (existsSync(to)) {
        await mkdir(join(backup, rel, ".."), { recursive: true });
        await cp(to, join(backup, rel), { recursive: true });
      }
      await rm(to, { recursive: true, force: true });
      await cp(from, to, { recursive: true });
    }

    if (oldPkg) {
      const deps = (p: string) => {
        const parsed = JSON.parse(p) as { dependencies?: unknown; devDependencies?: unknown };
        return JSON.stringify([parsed.dependencies ?? {}, parsed.devDependencies ?? {}]);
      };
      const newPkg = await readFile(pkgPath, "utf8");
      depsChanged = deps(oldPkg) !== deps(newPkg);
    }
    if (depsChanged) await this.#npmInstall();

    setRaw(this.#db, "update_staged", "");
    setRaw(this.#db, "update_stage_dir", "");
    setRaw(this.#db, "update_applied", s.latest);
    await rm(join(stageRoot, ".."), { recursive: true, force: true }).catch(() => undefined);
    this.#restart();
    return { ok: true, restarting: true, from: s.current, to: s.latest };
  }

  #log(text: string): void {
    void appendFile(join(this.#root, "logs", "update.log"), `${new Date().toISOString()} ${text}\n`).catch(
      () => undefined,
    );
  }

  async #tar(tarball: string, dest: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const child = spawn("tar", ["-xzf", tarball, "-C", dest], { windowsHide: true });
      let err = "";
      child.stderr.on("data", (d: Buffer) => (err += d.toString()));
      child.on("error", reject);
      child.on("exit", (code) =>
        code === 0 ? resolve() : reject(new PoolError(502, `tar saiu com ${code}: ${err}`)),
      );
    });
  }

  async #npmInstall(): Promise<void> {
    await new Promise<void>((resolve) => {
      const child = spawn("npm", ["install", "--omit=dev", "--ignore-scripts"], {
        cwd: this.#root,
        shell: true,
        windowsHide: true,
      });
      let out = "";
      child.stdout.on("data", (d: Buffer) => (out += d.toString()));
      child.stderr.on("data", (d: Buffer) => (out += d.toString()));
      child.on("error", (err) => {
        this.#log(`npm install falhou: ${err.message}`);
        resolve();
      });
      child.on("exit", (code) => {
        this.#log(`npm install saiu com ${code}: ${out.slice(-1000)}`);
        resolve();
      });
    });
  }

  #restart(): void {
    if (process.env.DRIVE_POOL_NO_RESTART === "1") {
      this.#log("restart suprimido por DRIVE_POOL_NO_RESTART=1");
      return;
    }
    if (process.platform !== "win32") {
      this.#log("fora do windows: reinicie o daemon manualmente");
      return;
    }
    const launcher = join(this.#root, "drive-pool.ps1").replaceAll("'", "''");
    const script =
      `Start-Sleep -Seconds 2; ` +
      `$c = Get-NetTCPConnection -LocalPort ${this.#port} -State Listen -ErrorAction SilentlyContinue; ` +
      `if ($c) { Stop-Process -Id ($c | Select-Object -First 1).OwningProcess -Force }; ` +
      `Start-Sleep -Seconds 1; ` +
      `Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','${launcher}'`;
    spawn("powershell", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", script], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    }).unref();
  }
}
