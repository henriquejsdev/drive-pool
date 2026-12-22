// language: TypeScript, file: src/library.ts
// *The virtual namespace index: one row per uploaded version. The latest non-deleted row
//  for a path is the file the pool serves; older rows stay for audit and land in the trash.*
import type { Db, FileRow, FolderRow } from "./db.ts";
import { PoolError } from "./errors.ts";
import { escapeLike } from "./util.ts";

export interface TrashRow extends FileRow {
  account_email: string;
}

export interface LargestRow extends FileRow {
  account_email: string;
}

export interface DuplicateGroup {
  sha256: string;
  size: number;
  count: number;
  /** bytes that could be freed by deleting all but one copy */
  wasted: number;
  files: { path: string; account: string }[];
}

export function latestFile(db: Db, virtualPath: string): FileRow | undefined {
  return (
    (db
      .prepare(
        "SELECT * FROM files WHERE virtual_path = ? AND deleted_at IS NULL ORDER BY version DESC, id DESC LIMIT 1",
      )
      .get(virtualPath) as unknown as FileRow | undefined) ?? undefined
  );
}

export function getFileRow(db: Db, id: number): FileRow | undefined {
  return (
    (db.prepare("SELECT * FROM files WHERE id = ?").get(id) as unknown as FileRow | undefined) ??
    undefined
  );
}

export function nextVersion(db: Db, virtualPath: string): number {
  const row = db.prepare("SELECT MAX(version) AS v FROM files WHERE virtual_path = ?").get(
    virtualPath,
  ) as { v: number | null };
  return (row.v ?? 0) + 1;
}

export function insertFile(
  db: Db,
  input: {
    virtualPath: string;
    accountId: number;
    driveFileId: string;
    size: number;
    sha256: string;
    mime: string;
    version: number;
    mtime?: number;
    /** pool uploads: the virtual path is the operator's, sync must never rewrite it */
    pathLocked?: boolean;
  },
): FileRow {
  const res = db
    .prepare(
      `INSERT INTO files (virtual_path, account_id, drive_file_id, size, sha256, mime, version, mtime, created_at, path_locked)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.virtualPath,
      input.accountId,
      input.driveFileId,
      input.size,
      input.sha256,
      input.mime,
      input.version,
      input.mtime ?? Date.now(),
      Date.now(),
      input.pathLocked ? 1 : 0,
    );
  return db.prepare("SELECT * FROM files WHERE id = ?").get(Number(res.lastInsertRowid)) as unknown as FileRow;
}

/** Move a row to the pool trash. `source` records who asked for it so sync knows not to undo it. */
export function markDeleted(db: Db, id: number, source = "pool"): void {
  db.prepare(
    `UPDATE files
     SET deleted_at = COALESCE(deleted_at, ?),
         trash_source = COALESCE(trash_source, ?)
     WHERE id = ?`,
  ).run(Date.now(), source, id);
}

export function listFiles(db: Db, prefix: string): FileRow[] {
  if (prefix === "/") {
    return db
      .prepare("SELECT * FROM files WHERE deleted_at IS NULL ORDER BY virtual_path, version DESC")
      .all() as unknown as FileRow[];
  }
  return db
    .prepare(
      `SELECT * FROM files
       WHERE deleted_at IS NULL
         AND (virtual_path = ? OR virtual_path LIKE ? ESCAPE '\\')
       ORDER BY virtual_path, version DESC`,
    )
    .all(prefix, `${escapeLike(prefix)}/%`) as unknown as FileRow[];
}

export function filesOnAccount(db: Db, accountId: number): { count: number; bytes: number } {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes FROM files WHERE account_id = ? AND deleted_at IS NULL",
    )
    .get(accountId) as { count: number; bytes: number };
  return { count: Number(row.count), bytes: Number(row.bytes) };
}

export function listTrash(db: Db, accountId?: number): TrashRow[] {
  const base = `SELECT f.*, a.email AS account_email
                FROM files f JOIN accounts a ON a.id = f.account_id
                WHERE f.deleted_at IS NOT NULL`;
  if (accountId !== undefined) {
    return db
      .prepare(`${base} AND f.account_id = ? ORDER BY f.deleted_at DESC, f.id DESC`)
      .all(accountId) as unknown as TrashRow[];
  }
  return db.prepare(`${base} ORDER BY f.deleted_at DESC, f.id DESC`).all() as unknown as TrashRow[];
}

export function trashStats(db: Db): { count: number; bytes: number } {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes FROM files WHERE deleted_at IS NOT NULL",
    )
    .get() as { count: number; bytes: number };
  return { count: Number(row.count), bytes: Number(row.bytes) };
}

export function restoreRow(db: Db, id: number, virtualPath: string): void {
  db.prepare(
    "UPDATE files SET virtual_path = ?, deleted_at = NULL, trash_source = NULL WHERE id = ?",
  ).run(virtualPath, id);
}

export function purgeRow(db: Db, id: number): void {
  db.prepare("DELETE FROM files WHERE id = ?").run(id);
}

/**
 * First path at or below `path` that no other active row occupies: `nome (2).ext`.
 * Shared by sync, restore and rename so the suffix rule is the same everywhere.
 */
export function freePath(db: Db, path: string, ownId: number): string {
  const taken = (candidate: string): boolean =>
    db
      .prepare(
        "SELECT id FROM files WHERE virtual_path = ? AND deleted_at IS NULL AND id != ? LIMIT 1",
      )
      .get(candidate, ownId) !== undefined;

  if (!taken(path)) return path;
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  const base = dot > slash ? path.slice(0, dot) : path;
  const ext = dot > slash ? path.slice(dot) : "";
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base} (${i})${ext}`;
    if (!taken(candidate)) return candidate;
  }
  return `${base} (${Date.now()})${ext}`;
}

/** Rename/move a file in the virtual namespace; locks the path so sync stops following Drive's name. */
export function renameFile(db: Db, from: string, to: string): FileRow {
  if (from === to) throw new PoolError(400, "origem e destino são iguais");
  if (to === "/") throw new PoolError(400, "destino precisa ser um arquivo, não a raiz");
  const row = latestFile(db, from);
  if (!row) throw new PoolError(404, `não existe no pool: ${from}`);
  const occupied = db
    .prepare("SELECT id FROM files WHERE virtual_path = ? AND deleted_at IS NULL AND id != ? LIMIT 1")
    .get(to, row.id);
  if (occupied) throw new PoolError(409, `já existe um arquivo em ${to}`);
  if (folderPathExists(db, to)) throw new PoolError(409, `já existe uma pasta em ${to}`);
  db.prepare("UPDATE files SET virtual_path = ?, path_locked = 1 WHERE id = ?").run(to, row.id);
  return { ...row, virtual_path: to, path_locked: 1 };
}

/**
 * Active rows sharing a non-empty sha256, fattest wasted space first. Only files uploaded
 * through the pool carry a hash (synced rows have an empty sha256), so this reports
 * duplicates the pool itself created.
 */
export function listDuplicates(db: Db, limit = 100): DuplicateGroup[] {
  const groups = db
    .prepare(
      `SELECT sha256, MAX(size) AS size, COUNT(*) AS count
       FROM files
       WHERE deleted_at IS NULL AND sha256 IS NOT NULL AND sha256 != ''
       GROUP BY sha256
       HAVING COUNT(*) > 1
       ORDER BY (COUNT(*) - 1) * MAX(size) DESC
       LIMIT ?`,
    )
    .all(limit) as unknown as { sha256: string; size: number; count: number }[];
  if (groups.length === 0) return [];
  const members = db.prepare(
    `SELECT f.virtual_path AS path, a.email AS account
     FROM files f JOIN accounts a ON a.id = f.account_id
     WHERE f.deleted_at IS NULL AND f.sha256 = ?
     ORDER BY f.virtual_path`,
  );
  return groups.map((g) => {
    const size = Number(g.size);
    const count = Number(g.count);
    return {
      sha256: g.sha256,
      size,
      count,
      wasted: (count - 1) * size,
      files: members.all(g.sha256) as unknown as { path: string; account: string }[],
    };
  });
}

export function listLargest(db: Db, accountId: number | undefined, limit: number): LargestRow[] {
  const base = `SELECT f.*, a.email AS account_email
                FROM files f JOIN accounts a ON a.id = f.account_id
                WHERE f.deleted_at IS NULL`;
  if (accountId !== undefined) {
    return db
      .prepare(`${base} AND f.account_id = ? ORDER BY f.size DESC, f.virtual_path LIMIT ?`)
      .all(accountId, limit) as unknown as LargestRow[];
  }
  return db
    .prepare(`${base} ORDER BY f.size DESC, f.virtual_path LIMIT ?`)
    .all(limit) as unknown as LargestRow[];
}

// ---------- virtual folders (so an empty "Nova pasta" actually persists) ----------

export function listFolders(db: Db): FolderRow[] {
  return db.prepare("SELECT * FROM folders ORDER BY virtual_path").all() as unknown as FolderRow[];
}

export function folderPathExists(db: Db, path: string): boolean {
  return db.prepare("SELECT 1 FROM folders WHERE virtual_path = ?").get(path) !== undefined;
}

export function createFolder(db: Db, path: string): FolderRow {
  if (path === "/") throw new PoolError(400, "não dá para criar a raiz");
  if (latestFile(db, path)) throw new PoolError(409, `já existe um arquivo em ${path}`);
  db.prepare("INSERT OR IGNORE INTO folders (virtual_path, created_at) VALUES (?, ?)").run(
    path,
    Date.now(),
  );
  return { virtual_path: path, created_at: Date.now() };
}

export function deleteFolder(db: Db, path: string): void {
  const files = db
    .prepare(
      "SELECT COUNT(*) AS n FROM files WHERE deleted_at IS NULL AND virtual_path LIKE ? ESCAPE '\\'",
    )
    .get(`${escapeLike(path)}/%`) as { n: number };
  const subfolders = db
    .prepare("SELECT COUNT(*) AS n FROM folders WHERE virtual_path LIKE ? ESCAPE '\\'")
    .get(`${escapeLike(path)}/%`) as { n: number };
  if (Number(files.n) > 0 || Number(subfolders.n) > 0) {
    throw new PoolError(409, "a pasta não está vazia");
  }
  db.prepare("DELETE FROM folders WHERE virtual_path = ?").run(path);
}

export function renameFolder(db: Db, from: string, to: string): { files: number } {
  if (from === "/" || to === "/") throw new PoolError(400, "não dá para renomear a raiz");
  if (from === to) throw new PoolError(400, "origem e destino são iguais");
  if (to === from || to.startsWith(`${from}/`)) {
    throw new PoolError(400, "não dá para mover uma pasta para dentro dela mesma");
  }
  const fromPrefix = `${from}/`;
  const toPrefix = `${to}/`;
  const hasSource =
    db.prepare("SELECT 1 FROM folders WHERE virtual_path = ?").get(from) !== undefined ||
    db
      .prepare("SELECT 1 FROM files WHERE deleted_at IS NULL AND virtual_path LIKE ? ESCAPE '\\' LIMIT 1")
      .get(`${escapeLike(from)}/%`) !== undefined;
  if (!hasSource) throw new PoolError(404, `pasta não existe: ${from}`);
  const clashFiles = db
    .prepare("SELECT 1 FROM files WHERE deleted_at IS NULL AND virtual_path LIKE ? ESCAPE '\\' LIMIT 1")
    .get(`${escapeLike(to)}/%`);
  const clashFolder = db
    .prepare("SELECT 1 FROM folders WHERE virtual_path = ? OR virtual_path LIKE ? ESCAPE '\\' LIMIT 1")
    .get(to, `${escapeLike(to)}/%`);
  if (clashFiles || clashFolder || latestFile(db, to)) {
    throw new PoolError(409, `já existe algo em ${to}`);
  }

  const res = db
    .prepare(
      `UPDATE files
       SET virtual_path = ? || substr(virtual_path, length(?) + 1), path_locked = 1
       WHERE deleted_at IS NULL AND virtual_path LIKE ? ESCAPE '\\'`,
    )
    .run(to, from, `${escapeLike(from)}/%`);
  db.prepare(
    "UPDATE folders SET virtual_path = ? || substr(virtual_path, length(?) + 1) WHERE virtual_path LIKE ? ESCAPE '\\'",
  ).run(to, from, `${escapeLike(from)}/%`);
  db.prepare("UPDATE folders SET virtual_path = ? WHERE virtual_path = ?").run(to, from);
  // keep the renamed folder itself as an explicit (possibly empty) folder
  createFolder(db, to);
  return { files: Number(res.changes) };
}

export function logOp(
  db: Db,
  op: string,
  payload: unknown,
  result: unknown,
): void {
  db.prepare("INSERT INTO ops_log (op, payload, result, created_at) VALUES (?, ?, ?, ?)").run(
    op,
    JSON.stringify(payload),
    JSON.stringify(result),
    Date.now(),
  );
}
