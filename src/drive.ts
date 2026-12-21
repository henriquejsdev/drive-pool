// language: TypeScript, file: src/drive.ts
// *Hand-rolled resumable upload instead of the SDK: chunked PUTs give real progress and
//  retry control. Every chunk except the last must be a multiple of 256 KB.*
// *Every Drive call goes through driveFetch: per-account pacing plus exponential backoff on
//  429/5xx and Google's rate-limit 403 reasons. Staying well under the per-user quota is
//  what keeps the account out of Google's throttle/abuse radar — see docs/GOOGLE-API.md.*
import { open } from "node:fs/promises";

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";

// Google allows ~10 queries/s per user and 12k/min per project; stay far below both.
const MIN_INTERVAL_MS = 110;
const MAX_ATTEMPTS = 5;

export class DriveError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Google's machine-readable reason, e.g. userRateLimitExceeded / storageQuotaExceeded */
    readonly reason: string | null = null,
  ) {
    super(message);
    this.name = "DriveError";
  }
}

function auth(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------- pacing + retry ----------

// One lane per access token (one per account while the token lives). Calls are spaced by
// MIN_INTERVAL_MS so a sync + upload + thumbnail burst never turns into a 50 req/s spike.
const lanes = new Map<string, { next: number }>();

async function pace(token: string): Promise<void> {
  const lane = lanes.get(token) ?? { next: 0 };
  lanes.set(token, lane);
  const now = Date.now();
  const at = Math.max(now, lane.next);
  lane.next = at + MIN_INTERVAL_MS;
  if (at > now) await sleep(at - now + Math.floor(Math.random() * 25));
}

/** Extract `error.errors[0].reason` (or `error.status`) from a Google error body. */
export function errorReason(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as {
      error?: { errors?: { reason?: string }[]; status?: string };
    };
    return parsed.error?.errors?.[0]?.reason ?? parsed.error?.status ?? null;
  } catch {
    return null;
  }
}

const RATE_REASONS =
  /^(userRateLimitExceeded|rateLimitExceeded|sharingRateLimitExceeded|backendError|internalError)$/i;
const HARD_QUOTA_REASONS = /^(storageQuotaExceeded|teamDriveFileLimitExceeded|dailyLimitExceeded)$/i;

/** True when a failed Drive response is worth retrying (429/408/5xx or a rate-limit 403). */
function retryReason(status: number, reason: string | null): boolean {
  if (status === 408 || status === 429 || status >= 500) return true;
  return status === 403 && reason !== null && RATE_REASONS.test(reason);
}

function backoffMs(attempt: number, retryAfter: string | null): number {
  let ms = Math.min(30_000, 800 * 2 ** attempt) + Math.floor(Math.random() * 400);
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs > 0) {
      ms = Math.max(ms, Math.min(60_000, secs * 1000));
    } else {
      const at = Date.parse(retryAfter);
      if (Number.isFinite(at)) ms = Math.max(ms, Math.min(60_000, at - Date.now()));
    }
  }
  return ms;
}

function rewrap(res: Response, text: string): Response {
  const headers = new Headers();
  const ct = res.headers.get("content-type");
  if (ct) headers.set("content-type", ct);
  return new Response(text, { status: res.status, statusText: res.statusText, headers });
}

/**
 * fetch() for the Drive API with per-token pacing and retry. Retries 408/429/5xx and 403s
 * whose reason is a rate limit; a hard quota 403 (`storageQuotaExceeded`) is returned as-is
 * so the caller can re-route the upload instead of burning retries.
 */
export async function driveFetch(
  token: string,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  let attempt = 0;
  for (;;) {
    await pace(token);
    let res: Response;
    try {
      res = await fetch(url, init);
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS - 1) {
        throw new DriveError(
          503,
          `rede: ${err instanceof Error ? err.message : String(err)}`,
          "network",
        );
      }
      await sleep(backoffMs(attempt++, null));
      continue;
    }
    if (res.ok || res.status === 308) return res;
    // 403 is ambiguous on Drive: rate limit vs permission vs hard quota. Read the reason.
    const status = res.status;
    if (status !== 403 && status !== 408 && status !== 429 && status < 500) return res;
    const text = await res.text().catch(() => "");
    const reason = errorReason(text);
    if (reason && HARD_QUOTA_REASONS.test(reason)) return rewrap(res, text);
    if (!retryReason(status, reason) || attempt >= MAX_ATTEMPTS - 1) return rewrap(res, text);
    await sleep(backoffMs(attempt++, res.headers.get("retry-after")));
  }
}

async function fail(res: Response, label: string): Promise<never> {
  const text = await res.text().catch(() => "");
  throw new DriveError(res.status, `${label}: ${res.status} ${text}`, errorReason(text));
}

// ---------- API calls ----------

export interface StorageQuota {
  limit: number;
  usage: number;
  usageInDrive: number;
}

export async function fetchQuota(token: string): Promise<StorageQuota> {
  const res = await driveFetch(token, `${API}/about?fields=storageQuota`, { headers: auth(token) });
  if (!res.ok) await fail(res, "about.get");
  const body = (await res.json()) as { storageQuota?: Record<string, string> };
  const q = body.storageQuota ?? {};
  return {
    limit: Number(q.limit ?? 0),
    usage: Number(q.usage ?? 0),
    usageInDrive: Number(q.usageInDrive ?? 0),
  };
}

export async function uploadResumable(
  token: string,
  opts: {
    filePath: string;
    name: string;
    mime: string;
    size: number;
    onProgress?: (sent: number) => void;
  },
): Promise<{ id: string }> {
  const init = await driveFetch(token, `${UPLOAD}/files?uploadType=resumable&fields=id`, {
    method: "POST",
    headers: {
      ...auth(token),
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": opts.mime,
      "x-upload-content-length": String(opts.size),
    },
    body: JSON.stringify({ name: opts.name }),
  });
  if (!init.ok) await fail(init, "resumable init");
  const session = init.headers.get("location");
  if (!session) throw new DriveError(502, "resumable init sem header Location");

  const CHUNK = 8 * 1024 * 1024;
  const fh = await open(opts.filePath, "r");
  try {
    const buf = Buffer.alloc(CHUNK);
    let offset = 0;
    while (offset < opts.size) {
      const want = Math.min(CHUNK, opts.size - offset);
      const { bytesRead } = await fh.read(buf, 0, want, offset);
      if (bytesRead <= 0) throw new DriveError(500, "leitura curta do arquivo local");
      const end = offset + bytesRead - 1;
      const res = await putChunk(token, session, buf.subarray(0, bytesRead), offset, end, opts.size);
      if (res.status === 308) {
        // Drive answers 308 with the range it already persisted; trust it over our own count
        const range = res.headers.get("range");
        offset = range ? Number(range.split("-")[1]) + 1 : end + 1;
      } else if (res.ok) {
        const body = (await res.json()) as { id?: string };
        if (!body.id) throw new DriveError(502, "resposta final sem id");
        return { id: body.id };
      } else {
        await fail(res, `chunk ${offset}-${end}`);
      }
      opts.onProgress?.(offset);
    }
  } finally {
    await fh.close();
  }
  throw new DriveError(502, "upload terminou sem resposta final");
}

async function putChunk(
  token: string,
  session: string,
  data: Buffer,
  start: number,
  end: number,
  total: number,
): Promise<Response> {
  let attempt = 0;
  for (;;) {
    await pace(token);
    let res: Response;
    try {
      res = await fetch(session, {
        method: "PUT",
        headers: { "content-range": `bytes ${start}-${end}/${total}` },
        // Buffer IS a Uint8Array at runtime; @types/node only narrows BodyInit to Uint8Array<ArrayBuffer>
        body: data as unknown as BodyInit,
      });
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS - 1) {
        throw new DriveError(503, `upload chunk: ${err instanceof Error ? err.message : String(err)}`, "network");
      }
      await sleep(backoffMs(attempt++, null));
      continue;
    }
    if (res.status === 308 || res.ok) return res;
    const status = res.status;
    if (status !== 403 && status !== 408 && status !== 429 && status < 500) return res;
    const text = await res.text().catch(() => "");
    const reason = errorReason(text);
    if (reason && HARD_QUOTA_REASONS.test(reason)) return rewrap(res, text);
    if (!retryReason(status, reason) || attempt >= MAX_ATTEMPTS - 1) return rewrap(res, text);
    await sleep(backoffMs(attempt++, res.headers.get("retry-after")));
  }
}

export async function createEmptyFile(
  token: string,
  name: string,
  mime: string,
): Promise<{ id: string }> {
  const res = await driveFetch(token, `${API}/files?fields=id`, {
    method: "POST",
    headers: { ...auth(token), "content-type": "application/json" },
    body: JSON.stringify({ name, mimeType: mime }),
  });
  if (!res.ok) await fail(res, "create vazio");
  const body = (await res.json()) as { id: string };
  return { id: body.id };
}

export interface OpenDownload {
  stream: ReadableStream<Uint8Array>;
  mime: string | null;
  status: number;
  contentRange: string | null;
  contentLength: number | null;
}

export async function openDownload(
  token: string,
  fileId: string,
  range?: string,
): Promise<OpenDownload> {
  const headers: Record<string, string> = auth(token);
  if (range) headers.range = range;
  const res = await driveFetch(
    token,
    `${API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    { headers },
  );
  if (!res.ok) await fail(res, "download");
  if (!res.body) throw new DriveError(502, "resposta sem corpo");
  const len = res.headers.get("content-length");
  return {
    stream: res.body as unknown as ReadableStream<Uint8Array>,
    mime: res.headers.get("content-type"),
    status: res.status,
    contentRange: res.headers.get("content-range"),
    contentLength: len !== null && Number.isFinite(Number(len)) ? Number(len) : null,
  };
}

// ---------- thumbnails ----------

export interface ThumbResult {
  data: Uint8Array;
  mime: string;
}

function sizedThumbUrl(link: string, size: number): string {
  const s = Math.max(32, Math.min(1024, Math.trunc(size)));
  if (/=s\d+/.test(link)) return link.replace(/=s\d+.*$/, `=s${s}`);
  if (/=w\d+-h\d+/.test(link)) return link.replace(/=w\d+-h\d+.*$/, `=s${s}`);
  return `${link}=s${s}`;
}

const IMAGE_FALLBACK_MAX = 6 * 1024 * 1024;

/**
 * Thumbnail bytes for a Drive file. Drive renders thumbnails for most image/video/PDF
 * uploads via `thumbnailLink` (signed, short-lived, fetched without the bearer token);
 * small images without one are downloaded once and served as-is. Returns null when no
 * thumbnail is available — callers treat that as "show the type icon".
 */
export async function fetchThumbnail(
  token: string,
  fileId: string,
  size: number,
): Promise<ThumbResult | null> {
  const metaRes = await driveFetch(
    token,
    `${API}/files/${encodeURIComponent(fileId)}?fields=thumbnailLink,mimeType,size&supportsAllDrives=true`,
    { headers: auth(token) },
  );
  if (!metaRes.ok) await fail(metaRes, "thumbnail meta");
  const meta = (await metaRes.json()) as { thumbnailLink?: string; mimeType?: string; size?: string };

  if (meta.thumbnailLink) {
    try {
      const res = await fetch(sizedThumbUrl(meta.thumbnailLink, size), {
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const ct = (res.headers.get("content-type") ?? "image/jpeg").toLowerCase();
        if (ct.startsWith("image/")) {
          return { data: new Uint8Array(await res.arrayBuffer()), mime: ct };
        }
      }
    } catch {
      // fall through: try the small-image path or report "no thumbnail"
    }
  }

  const bytes = Number(meta.size ?? 0);
  const smallImage =
    (meta.mimeType ?? "").startsWith("image/") && bytes > 0 && bytes <= IMAGE_FALLBACK_MAX;
  if (smallImage) {
    const dl = await openDownload(token, fileId);
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = dl.stream.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > IMAGE_FALLBACK_MAX) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return {
      data: new Uint8Array(Buffer.concat(chunks.map((c) => Buffer.from(c)))),
      mime: meta.mimeType ?? "image/jpeg",
    };
  }
  return null;
}

// ---------- mutations ----------

export async function setTrashed(token: string, fileId: string, trashed: boolean): Promise<void> {
  const res = await driveFetch(
    token,
    `${API}/files/${encodeURIComponent(fileId)}?fields=id,trashed&supportsAllDrives=true`,
    {
      method: "PATCH",
      headers: { ...auth(token), "content-type": "application/json" },
      body: JSON.stringify({ trashed }),
    },
  );
  if (!res.ok) await fail(res, `${trashed ? "trash" : "untrash"} ${fileId}`);
}

export async function trashFile(token: string, fileId: string): Promise<void> {
  await setTrashed(token, fileId, true);
}

/** Permanently delete a Drive file. 404 means it is already gone, which is the goal. */
export async function deletePermanently(token: string, fileId: string): Promise<void> {
  const res = await driveFetch(
    token,
    `${API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    { method: "DELETE", headers: auth(token) },
  );
  if (res.status === 404) return;
  if (!res.ok) await fail(res, `delete ${fileId}`);
}

export async function revokeToken(token: string): Promise<void> {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }).toString(),
  });
}
