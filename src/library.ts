// language: TypeScript, file: src/library.ts
// *The virtual namespace index: one row per uploaded version. The latest non-deleted row
//  for a path is the file the pool serves; older rows stay for audit.*
import type { Db, FileRow } from "./db.ts";

export function latestFile(db: Db, virtualPath: string): FileRow | undefined {
  return (
    (db
      .prepare(
        "SELECT * FROM files WHERE virtual_path = ? AND deleted_at IS NULL ORDER BY version DESC LIMIT 1",
      )
      .get(virtualPath) as unknown as FileRow | undefined) ?? undefined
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
  },
): FileRow {
  const res = db
    .prepare(
      `INSERT INTO files (virtual_path, account_id, drive_file_id, size, sha256, mime, version, mtime, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    );
  return db.prepare("SELECT * FROM files WHERE id = ?").get(Number(res.lastInsertRowid)) as unknown as FileRow;
}

export function markDeleted(db: Db, id: number): void {
  db.prepare("UPDATE files SET deleted_at = ? WHERE id = ?").run(Date.now(), id);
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
       WHERE deleted_at IS NULL AND (virtual_path = ? OR virtual_path LIKE ? || '/%')
       ORDER BY virtual_path, version DESC`,
    )
    .all(prefix, prefix) as unknown as FileRow[];
}

export function filesOnAccount(db: Db, accountId: number): { count: number; bytes: number } {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes FROM files WHERE account_id = ? AND deleted_at IS NULL",
    )
    .get(accountId) as { count: number; bytes: number };
  return { count: Number(row.count), bytes: Number(row.bytes) };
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
