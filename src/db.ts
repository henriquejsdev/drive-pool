// language: TypeScript, file: src/db.ts
// *node:sqlite is synchronous; never hold a transaction open across an await that touches
//  the network (Drive calls) or WAL writers queue up behind it.*
import { DatabaseSync } from "node:sqlite";
import type { Config } from "./config.ts";

export interface AccountRow {
  id: number;
  email: string;
  display_name: string | null;
  refresh_token_enc: string;
  scope: string | null;
  quota_limit: number;
  quota_used: number;
  quota_updated_at: number;
  status: string;
  created_at: number;
}

export interface FileRow {
  id: number;
  virtual_path: string;
  account_id: number;
  drive_file_id: string;
  size: number;
  sha256: string | null;
  mime: string | null;
  version: number;
  mtime: number | null;
  created_at: number;
  deleted_at: number | null;
}

export type Db = DatabaseSync;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS accounts (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  email             TEXT NOT NULL UNIQUE,
  display_name      TEXT,
  refresh_token_enc TEXT NOT NULL,
  scope             TEXT,
  quota_limit       INTEGER NOT NULL DEFAULT 0,
  quota_used        INTEGER NOT NULL DEFAULT 0,
  quota_updated_at  INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'active',
  created_at        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS files (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  virtual_path  TEXT NOT NULL,
  account_id    INTEGER NOT NULL REFERENCES accounts(id),
  drive_file_id TEXT NOT NULL,
  size          INTEGER NOT NULL DEFAULT 0,
  sha256        TEXT,
  mime          TEXT,
  version       INTEGER NOT NULL DEFAULT 1,
  mtime         INTEGER,
  created_at    INTEGER NOT NULL,
  deleted_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_files_path ON files(virtual_path);
CREATE INDEX IF NOT EXISTS idx_files_account ON files(account_id);
CREATE INDEX IF NOT EXISTS idx_files_drive ON files(account_id, drive_file_id);

CREATE TABLE IF NOT EXISTS ops_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  op         TEXT NOT NULL,
  payload    TEXT,
  result     TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export function openDb(cfg: Config): Db {
  const db = new DatabaseSync(cfg.dbPath);
  db.exec(SCHEMA);
  return db;
}
