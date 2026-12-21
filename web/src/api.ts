// language: TypeScript, file: web/src/api.ts
export interface Account {
  id: number;
  email: string;
  displayName: string | null;
  status: string;
  quota: { limit: number; used: number; free: number };
  files: { count: number; bytes: number };
}

export interface FileEntry {
  path: string;
  size: number;
  mime: string | null;
  version: number;
  account: string;
  driveFileId: string;
  createdAt: number;
  modifiedAt?: number;
}

export interface LargestEntry extends FileEntry {
  id: number;
}

export interface DuplicateGroup {
  sha256: string;
  size: number;
  count: number;
  wasted: number;
  files: { path: string; account: string }[];
}

export interface TrashEntry {
  id: number;
  path: string;
  size: number;
  mime: string | null;
  version: number;
  account: string;
  driveFileId: string;
  deletedAt: number;
  /** "pool" (deleted in the pool), "drive" (deleted in Google Drive), "version" (superseded) */
  source: string | null;
}

export interface DaemonStatus {
  ok: boolean;
  daemon: string;
  dataDir: string;
  version?: string;
  repoUrl?: string | null;
  accounts: number;
  totalLimit: number;
  totalUsed: number;
  files: number;
  bytes: number;
  trashCount?: number;
  trashBytes?: number;
}

export type PlacementPolicy = "most_free" | "round_robin" | "affinity";

export interface Settings {
  placementPolicy: PlacementPolicy;
  reserveMb: number;
  autoUpdate: boolean;
}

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

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) message = body.error.message;
    } catch {
      // non-JSON error body: keep the status line
    }
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as T;
}

function postJson<T>(path: string, payload: unknown, method = "POST"): Promise<T> {
  return call<T>(path, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function listAccounts(fresh = false): Promise<Account[]> {
  return call(`/accounts${fresh ? "?fresh=1" : ""}`);
}

export function listFiles(prefix = "/"): Promise<FileEntry[]> {
  return call(`/files?prefix=${encodeURIComponent(prefix)}`);
}

export function listFolders(): Promise<{ folders: { path: string; createdAt: number }[] }> {
  return call("/folders");
}

export function createFolder(path: string): Promise<{ path: string }> {
  return postJson("/folders", { path });
}

export function deleteFolder(path: string): Promise<{ removed: string }> {
  return call(`/folders?path=${encodeURIComponent(path)}`, { method: "DELETE" });
}

export function renameFolder(from: string, to: string): Promise<{ from: string; to: string; files: number }> {
  return postJson("/folders/rename", { from, to });
}

export function moveFile(from: string, to: string): Promise<{ from: string; to: string; version: number }> {
  return postJson("/files/move", { from, to });
}

export function getStatus(): Promise<DaemonStatus> {
  return call("/status");
}

export function connectAccount(): Promise<{ url: string; opened: boolean }> {
  return call("/accounts/connect?open=0", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}

export function disconnectAccount(
  id: number,
  confirm = false,
): Promise<{ removed: string; filesRemoved: number }> {
  return call(`/accounts/${id}${confirm ? "?confirm=true" : ""}`, { method: "DELETE" });
}

export function deleteFile(path: string, force = false): Promise<{ removed: string }> {
  return call(`/files?path=${encodeURIComponent(path)}${force ? "&force=1" : ""}`, {
    method: "DELETE",
  });
}

export function listLargest(account?: string, limit = 100): Promise<LargestEntry[]> {
  const qs = new URLSearchParams({ limit: String(limit) });
  if (account && account !== "all") qs.set("account", account);
  return call(`/files/largest?${qs.toString()}`);
}

export function listDuplicates(limit = 100): Promise<DuplicateGroup[]> {
  return call(`/files/duplicates?limit=${limit}`);
}

// ---------- trash ----------

export function listTrash(account?: string): Promise<TrashEntry[]> {
  const qs = account && account !== "all" ? `?account=${encodeURIComponent(account)}` : "";
  return call(`/trash${qs}`);
}

export interface RestoreResult {
  restored: string;
  originalPath: string;
  renamed: boolean;
  warning: string | null;
}

export function restoreTrash(input: { id?: number; path?: string; force?: boolean }): Promise<RestoreResult> {
  return postJson("/trash/restore", input);
}

export function purgeTrash(input: { id?: number; path?: string; force?: boolean }): Promise<{ purged: string; id: number }> {
  return postJson("/trash/purge", input);
}

export function emptyTrash(
  account?: string,
): Promise<{ purged: number; failed: number; failures: { path: string; error: string }[] }> {
  const qs = account && account !== "all" ? `?account=${encodeURIComponent(account)}` : "";
  return call(`/trash${qs}`, { method: "DELETE" });
}

export function getSettings(): Promise<Settings> {
  return call("/settings");
}

export function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  return postJson("/settings", patch, "PUT");
}

export function getUpdate(): Promise<UpdateState> {
  return call("/update");
}

export function checkUpdate(): Promise<UpdateState> {
  return call("/update/check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}

export function applyUpdate(): Promise<{ ok: boolean; restarting: boolean; from: string; to: string }> {
  return call("/update/apply", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}

export interface SyncReport {
  account: string;
  mode: string;
  scanned: number;
  imported: number;
  updated: number;
  removed: number;
  skipped: number;
  foldersRescanned: number;
}

export function syncNow(full = false): Promise<SyncReport[]> {
  return call(`/sync?full=${full ? "1" : "0"}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}

export function downloadUrl(path: string): string {
  return `/files/download?path=${encodeURIComponent(path)}`;
}

export function previewUrl(path: string): string {
  return `/files/preview?path=${encodeURIComponent(path)}`;
}

export function thumbUrl(path: string, size = 256): string {
  return `/files/thumb?path=${encodeURIComponent(path)}&size=${size}`;
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "?";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 || v >= 100 ? 0 : 1)} ${units[i]}`;
}
