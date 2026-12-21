// language: TypeScript, file: src/util.ts
import { PoolError } from "./errors.ts";

export function normalizePath(input: string): string {
  const raw = (input ?? "").trim().replaceAll("\\", "/");
  if (!raw) throw new PoolError(400, "path vazio");
  const parts = raw.split("/").filter((p) => p.length > 0 && p !== ".");
  if (parts.some((p) => p === "..")) throw new PoolError(400, "path não pode conter ..");
  return "/" + parts.join("/");
}

export function dirnameOf(virtualPath: string): string {
  const i = virtualPath.lastIndexOf("/");
  return i <= 0 ? "/" : virtualPath.slice(0, i);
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

export function quotaBar(used: number, limit: number, width = 12): string {
  if (limit <= 0) return "░".repeat(width);
  const filled = Math.min(width, Math.round((used / limit) * width));
  return "█".repeat(filled) + "░".repeat(width - filled);
}
