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

export function listAccounts(fresh = false): Promise<Account[]> {
  return call(`/accounts${fresh ? "?fresh=1" : ""}`);
}

export function listFiles(prefix = "/"): Promise<FileEntry[]> {
  return call(`/files?prefix=${encodeURIComponent(prefix)}`);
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

export function getSettings(): Promise<Settings> {
  return call("/settings");
}

export function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  return call("/settings", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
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
