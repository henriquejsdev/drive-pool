// language: TypeScript, file: src/sync.ts
// *Imports what already lives in each Drive into the index. Full scan rebuilds paths from
//  parent ids; incremental uses changes.list. Folder renames do not emit changes for the
//  children, so any folder change forces a full rescan of that account.*
import { listAccounts } from "./accounts.ts";
import type { AccountRow, Db, FileRow } from "./db.ts";
import { driveFetch } from "./drive.ts";
import { PoolError } from "./errors.ts";
import { freePath, insertFile, nextVersion } from "./library.ts";
import type { OAuthManager } from "./oauth.ts";
import { getRaw, setRaw } from "./settings.ts";

const API = "https://www.googleapis.com/drive/v3";
const FOLDER = "application/vnd.google-apps.folder";
// native Google docs have no binary to download through alt=media
const SKIP_PREFIXES = ["application/vnd.google-apps."];
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

interface RemoteFile {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  size?: string;
  modifiedTime?: string;
  trashed?: boolean;
}

interface Change {
  fileId: string;
  removed?: boolean;
  file?: RemoteFile;
}

export interface SyncReport {
  account: string;
  mode: "full" | "incremental";
  scanned: number;
  imported: number;
  updated: number;
  removed: number;
  skipped: number;
  foldersRescanned: number;
}

function cleanSegment(name: string): string {
  let seg = name
    .replace(/[\\/]/g, "-")
    .replace(CONTROL_CHARS, "")
    .trim();
  if (seg.length > 200) seg = seg.slice(0, 200).trim();
  // a Drive item literally named "." or ".." must not produce an unreachable virtual path
  if (seg === "" || seg === "." || seg === "..") seg = "_";
  return seg;
}

export class SyncEngine {
  readonly #db: Db;
  readonly #oauth: OAuthManager;
  readonly #active = new Set<number>();

  constructor(db: Db, oauth: OAuthManager) {
    this.#db = db;
    this.#oauth = oauth;
  }

  async syncAll(full = false): Promise<SyncReport[]> {
    const out: SyncReport[] = [];
    for (const account of listAccounts(this.#db)) {
      if (account.status !== "active") continue;
      out.push(await this.syncAccount(account, full));
    }
    return out;
  }

  async syncAccount(account: AccountRow, full = false): Promise<SyncReport> {
    if (this.#active.has(account.id)) {
      throw new PoolError(409, `sincronização de ${account.email} já está em andamento`);
    }
    this.#active.add(account.id);
    try {
      const token = await this.#oauth.accessTokenFor(account);
      const tokenKey = `sync_token:${account.id}`;
      const stored = getRaw(this.#db, tokenKey);
      if (full || !stored) return await this.#fullScan(account, token);
      return await this.#incremental(account, token, stored);
    } finally {
      this.#active.delete(account.id);
    }
  }

  async #getJson<T>(token: string, url: string): Promise<T> {
    // driveFetch paces and backs off on 429/5xx/rate-limit 403, so a big scan never
    // hammers one account into a throttle
    const res = await driveFetch(token, url, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw new PoolError(res.status, `Drive: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  }

  async #listAll(token: string): Promise<{ files: RemoteFile[]; incomplete: boolean }> {
    const all: RemoteFile[] = [];
    let incomplete = false;
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: "trashed = false",
        fields: "nextPageToken, incompleteSearch, files(id,name,mimeType,parents,size,modifiedTime)",
        pageSize: "1000",
        includeItemsFromAllDrives: "true",
        supportsAllDrives: "true",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const body = await this.#getJson<{
        files?: RemoteFile[];
        nextPageToken?: string;
        incompleteSearch?: boolean;
      }>(token, `${API}/files?${params}`);
      // Drive may return a partial listing (large drive, shared drive, transient error);
      // it is not safe to prune against it
      if (body.incompleteSearch) incomplete = true;
      all.push(...(body.files ?? []));
      pageToken = body.nextPageToken;
    } while (pageToken);
    return { files: all, incomplete };
  }

  async #startToken(token: string): Promise<string> {
    const body = await this.#getJson<{ startPageToken: string }>(
      token,
      `${API}/changes/startPageToken`,
    );
    return body.startPageToken;
  }

  #pathFromTree(f: RemoteFile, byId: Map<string, RemoteFile>): string | null {
    const segments: string[] = [cleanSegment(f.name)];
    const seen = new Set<string>([f.id]);
    let cur = f;
    let depth = 0;
    while (depth++ < 100) {
      const parentId = cur.parents?.[0];
      if (!parentId) break;
      const parent = byId.get(parentId);
      if (!parent) break; // reached the account root
      if (seen.has(parent.id)) return null; // cycle in corrupted metadata
      if (!parent.parents || parent.parents.length === 0) break; // root itself
      seen.add(parent.id);
      segments.unshift(cleanSegment(parent.name));
      cur = parent;
    }
    return "/" + segments.join("/");
  }

  async #fullScan(account: AccountRow, token: string): Promise<SyncReport> {
    // capture the delta cursor BEFORE listing so nothing changed mid-scan is lost
    const startToken = await this.#startToken(token);
    const scanStartedAt = Date.now();
    const { files: remote, incomplete } = await this.#listAll(token);
    const byId = new Map(remote.map((f) => [f.id, f]));

    let imported = 0;
    let updated = 0;
    let skipped = 0;

    this.#db.exec("BEGIN");
    try {
      for (const f of remote) {
        if (f.mimeType === FOLDER || SKIP_PREFIXES.some((p) => f.mimeType.startsWith(p))) {
          skipped++;
          continue;
        }
        const path = this.#pathFromTree(f, byId);
        if (!path) {
          skipped++;
          continue;
        }
        const outcome = this.#upsert(account.id, f, path);
        if (outcome === "imported") imported++;
        else if (outcome === "updated") updated++;
      }

      // prune: active rows whose remote file no longer exists on this account.
      // source 'drive' so a later restore inside Google Drive resurrects the row.
      // A partial listing is not evidence of deletion, and rows created while the scan
      // was running may simply not be in it yet, so neither is pruned.
      const live = new Set(remote.map((f) => f.id));
      const indexed = this.#db
        .prepare(
          "SELECT id, drive_file_id, created_at FROM files WHERE account_id = ? AND deleted_at IS NULL",
        )
        .all(account.id) as unknown as { id: number; drive_file_id: string; created_at: number }[];
      let removed = 0;
      if (!incomplete) {
        for (const row of indexed) {
          if (Number(row.created_at) >= scanStartedAt) continue;
          if (!live.has(row.drive_file_id)) {
            this.#db
              .prepare("UPDATE files SET deleted_at = ?, trash_source = 'drive' WHERE id = ?")
              .run(Date.now(), row.id);
            removed++;
          }
        }
      }
      this.#db.exec("COMMIT");
      setRaw(this.#db, `sync_token:${account.id}`, startToken);
      return {
        account: account.email,
        mode: "full",
        scanned: remote.length,
        imported,
        updated,
        removed,
        skipped,
        foldersRescanned: 0,
      };
    } catch (err) {
      this.#db.exec("ROLLBACK");
      throw err;
    }
  }

  async #incremental(account: AccountRow, token: string, pageToken: string): Promise<SyncReport> {
    const cache = new Map<string, RemoteFile | null>();
    let scanned = 0;
    let imported = 0;
    let updated = 0;
    let removed = 0;
    let skipped = 0;
    let folderChanged = false;
    let current: string | null = pageToken;
    let newToken: string | null = null;

    while (current) {
      const params = new URLSearchParams({
        pageToken: current,
        pageSize: "1000",
        includeItemsFromAllDrives: "true",
        supportsAllDrives: "true",
        fields:
          "nextPageToken, newStartPageToken, changes(fileId, removed, file(id,name,mimeType,parents,size,modifiedTime,trashed))",
      });
      const res = await driveFetch(token, `${API}/changes?${params}`, {
        headers: { authorization: `Bearer ${token}` },
      });
      if (res.status === 410) return this.#fullScan(account, token); // cursor expired
      if (!res.ok) throw new PoolError(res.status, `changes.list: ${res.status} ${await res.text()}`);
      const body = (await res.json()) as {
        changes?: Change[];
        nextPageToken?: string;
        newStartPageToken?: string;
      };
      for (const change of body.changes ?? []) {
        scanned++;
        const f = change.file;
        if (change.removed || (f && f.trashed)) {
          removed += this.#markDriveDeleted(account.id, change.fileId);
          cache.delete(change.fileId);
          continue;
        }
        if (!f) {
          skipped++;
          continue;
        }
        if (f.mimeType === FOLDER) {
          folderChanged = true;
          continue;
        }
        if (SKIP_PREFIXES.some((p) => f.mimeType.startsWith(p))) {
          skipped++;
          continue;
        }
        const path = await this.#resolvePath(token, f, cache);
        if (!path) {
          skipped++;
          continue;
        }
        const outcome = this.#upsert(account.id, f, path);
        if (outcome === "imported") imported++;
        else if (outcome === "updated") updated++;
      }
      newToken = body.newStartPageToken ?? newToken;
      current = body.nextPageToken ?? null;
    }

    if (newToken) setRaw(this.#db, `sync_token:${account.id}`, newToken);

    // folder rename/move does not emit changes for the children: rebuild paths
    if (folderChanged) {
      const again = await this.#fullScan(account, token);
      return {
        ...again,
        mode: "incremental",
        scanned: scanned + again.scanned,
        imported: imported + again.imported,
        updated: updated + again.updated,
        removed: removed + again.removed,
        skipped: skipped + again.skipped,
        foldersRescanned: 1,
      };
    }

    return {
      account: account.email,
      mode: "incremental",
      scanned,
      imported,
      updated,
      removed,
      skipped,
      foldersRescanned: 0,
    };
  }

  async #resolvePath(
    token: string,
    f: RemoteFile,
    cache: Map<string, RemoteFile | null>,
  ): Promise<string | null> {
    const segments: string[] = [cleanSegment(f.name)];
    const seen = new Set<string>([f.id]);
    let parentId = f.parents?.[0];
    let depth = 0;
    while (parentId) {
      // a cycle, an unfetchable parent or a path deeper than the cap is a skip, not a
      // truncated path: returning a wrong path would rename the row away from its folder
      if (depth++ >= 100) return null;
      if (seen.has(parentId)) return null;
      seen.add(parentId);
      let parent = cache.get(parentId);
      if (parent === undefined) {
        const res = await driveFetch(
          token,
          `${API}/files/${encodeURIComponent(parentId)}?fields=id,name,parents,mimeType&supportsAllDrives=true`,
          { headers: { authorization: `Bearer ${token}` } },
        );
        parent = res.ok ? ((await res.json()) as RemoteFile) : null;
        cache.set(parentId, parent);
      }
      if (!parent) return null;
      if (!parent.parents || parent.parents.length === 0) break; // account root
      segments.unshift(cleanSegment(parent.name));
      parentId = parent.parents?.[0];
    }
    return "/" + segments.join("/");
  }

  #markDriveDeleted(accountId: number, driveFileId: string): number {
    const res = this.#db
      .prepare(
        "UPDATE files SET deleted_at = ?, trash_source = 'drive' WHERE account_id = ? AND drive_file_id = ? AND deleted_at IS NULL",
      )
      .run(Date.now(), accountId, driveFileId);
    return Number(res.changes);
  }

  #upsert(accountId: number, f: RemoteFile, desiredPath: string): "imported" | "updated" | "skipped" {
    const existing = this.#db
      .prepare("SELECT * FROM files WHERE account_id = ? AND drive_file_id = ? ORDER BY id DESC LIMIT 1")
      .get(accountId, f.id) as unknown as FileRow | undefined;
    const size = Number(f.size ?? 0);
    const mtime = f.modifiedTime ? Date.parse(f.modifiedTime) : Date.now();

    if (existing) {
      if (existing.deleted_at !== null) {
        // Only a file that disappeared from Drive (deleted there) may come back by itself,
        // when the operator restores it inside Google Drive. Pool trash and superseded
        // versions stay where the operator put them.
        if (existing.trash_source !== "drive") return "skipped";
        const path = freePath(this.#db, desiredPath, existing.id);
        this.#db
          .prepare(
            "UPDATE files SET virtual_path = ?, deleted_at = NULL, trash_source = NULL, size = ?, mtime = ?, sha256 = '' WHERE id = ?",
          )
          .run(path, size, mtime, existing.id);
        return "updated";
      }
      if (existing.path_locked === 1) {
        // operator renamed/moved it in the pool: keep their path, follow only content metadata
        if (Number(existing.size) !== size || (existing.mtime ?? 0) !== mtime) {
          this.#db
            .prepare("UPDATE files SET size = ?, mtime = ?, sha256 = '' WHERE id = ?")
            .run(size, mtime, existing.id);
          return "updated";
        }
        return "skipped";
      }
      if (existing.virtual_path !== desiredPath) {
        const path = freePath(this.#db, desiredPath, existing.id);
        this.#db
          .prepare("UPDATE files SET virtual_path = ?, size = ?, mtime = ?, sha256 = '' WHERE id = ?")
          .run(path, size, mtime, existing.id);
        return "updated";
      }
      if (Number(existing.size) !== size || (existing.mtime ?? 0) !== mtime) {
        this.#db
          .prepare("UPDATE files SET size = ?, mtime = ?, sha256 = '' WHERE id = ?")
          .run(size, mtime, existing.id);
        return "updated";
      }
      return "skipped";
    }

    const path = freePath(this.#db, desiredPath, -1);
    insertFile(this.#db, {
      virtualPath: path,
      accountId,
      driveFileId: f.id,
      size,
      sha256: "",
      mime: f.mimeType,
      version: nextVersion(this.#db, path),
      mtime,
    });
    return "imported";
  }
}
