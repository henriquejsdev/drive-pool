// language: TypeScript, file: src/drive.ts
// *Hand-rolled resumable upload instead of the SDK: chunked PUTs give real progress and
//  retry control. Every chunk except the last must be a multiple of 256 KB.*
import { open } from "node:fs/promises";

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";

export class DriveError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "DriveError";
  }
}

function auth(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

export interface StorageQuota {
  limit: number;
  usage: number;
  usageInDrive: number;
}

export async function fetchQuota(token: string): Promise<StorageQuota> {
  const res = await fetch(`${API}/about?fields=storageQuota`, { headers: auth(token) });
  if (!res.ok) throw new DriveError(res.status, `about.get: ${res.status} ${await res.text()}`);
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
  const init = await fetch(`${UPLOAD}/files?uploadType=resumable&fields=id`, {
    method: "POST",
    headers: {
      ...auth(token),
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": opts.mime,
      "x-upload-content-length": String(opts.size),
    },
    body: JSON.stringify({ name: opts.name }),
  });
  if (!init.ok) throw new DriveError(init.status, `resumable init: ${init.status} ${await init.text()}`);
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
      const res = await putChunk(session, buf.subarray(0, bytesRead), offset, end, opts.size);
      if (res.status === 308) {
        // Drive answers 308 with the range it already persisted; trust it over our own count
        const range = res.headers.get("range");
        offset = range ? Number(range.split("-")[1]) + 1 : end + 1;
      } else if (res.ok) {
        const body = (await res.json()) as { id?: string };
        if (!body.id) throw new DriveError(502, "resposta final sem id");
        return { id: body.id };
      } else {
        throw new DriveError(res.status, `chunk ${offset}-${end}: ${res.status} ${await res.text()}`);
      }
      opts.onProgress?.(offset);
    }
  } finally {
    await fh.close();
  }
  throw new DriveError(502, "upload terminou sem resposta final");
}

async function putChunk(
  session: string,
  data: Buffer,
  start: number,
  end: number,
  total: number,
): Promise<Response> {
  let attempt = 0;
  for (;;) {
    const res = await fetch(session, {
      method: "PUT",
      headers: { "content-range": `bytes ${start}-${end}/${total}` },
      // Buffer IS a Uint8Array at runtime; @types/node only narrows BodyInit to Uint8Array<ArrayBuffer>
      body: data as unknown as BodyInit,
    });
    if (res.status === 308 || res.ok) return res;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= 4) return res;
    const waitMs = Math.min(30_000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 500);
    await new Promise((r) => setTimeout(r, waitMs));
    attempt++;
  }
}

export async function createEmptyFile(
  token: string,
  name: string,
  mime: string,
): Promise<{ id: string }> {
  const res = await fetch(`${API}/files?fields=id`, {
    method: "POST",
    headers: { ...auth(token), "content-type": "application/json" },
    body: JSON.stringify({ name, mimeType: mime }),
  });
  if (!res.ok) throw new DriveError(res.status, `create vazio: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { id: string };
  return { id: body.id };
}

export interface OpenDownload {
  stream: ReadableStream<Uint8Array>;
  mime: string | null;
}

export async function openDownload(token: string, fileId: string): Promise<OpenDownload> {
  const res = await fetch(`${API}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: auth(token),
  });
  if (!res.ok) throw new DriveError(res.status, `download: ${res.status} ${await res.text()}`);
  if (!res.body) throw new DriveError(502, "resposta sem corpo");
  return {
    stream: res.body as unknown as ReadableStream<Uint8Array>,
    mime: res.headers.get("content-type"),
  };
}

export async function setTrashed(token: string, fileId: string, trashed: boolean): Promise<void> {
  const res = await fetch(
    `${API}/files/${encodeURIComponent(fileId)}?fields=id,trashed&supportsAllDrives=true`,
    {
      method: "PATCH",
      headers: { ...auth(token), "content-type": "application/json" },
      body: JSON.stringify({ trashed }),
    },
  );
  if (!res.ok) {
    throw new DriveError(
      res.status,
      `${trashed ? "trash" : "untrash"} ${fileId}: ${res.status} ${await res.text()}`,
    );
  }
}

export async function trashFile(token: string, fileId: string): Promise<void> {
  await setTrashed(token, fileId, true);
}

/** Permanently delete a Drive file. 404 means it is already gone, which is the goal. */
export async function deletePermanently(token: string, fileId: string): Promise<void> {
  const res = await fetch(
    `${API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    { method: "DELETE", headers: auth(token) },
  );
  if (res.status === 404) return;
  if (!res.ok) {
    throw new DriveError(res.status, `delete ${fileId}: ${res.status} ${await res.text()}`);
  }
}

export async function revokeToken(token: string): Promise<void> {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }).toString(),
  });
}
