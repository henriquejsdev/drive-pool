// language: TypeScript, file: web/src/filetypes.ts
// Maps a file path/mime to a Drive-style kind: icon, colour class, and whether the
// daemon can stream it inline (preview) or ask Drive for a thumbnail.
import type { IconName } from "./components/Icon.tsx";

export type FileKind =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "doc"
  | "sheet"
  | "slides"
  | "archive"
  | "code"
  | "text"
  | "exe"
  | "other";

const EXT_KIND: Record<string, FileKind> = {};
function reg(kind: FileKind, exts: string): void {
  for (const e of exts.split(" ")) EXT_KIND[e] = kind;
}

reg("image", "png jpg jpeg gif webp bmp avif svg ico heic heif tif tiff");
reg("video", "mp4 m4v webm ogv mov mkv avi mpg mpeg 3gp");
reg("audio", "mp3 wav ogg oga flac aac m4a opus wma mid midi");
reg("pdf", "pdf");
reg("doc", "doc docx odt rtf pages");
reg("sheet", "xls xlsx ods csv tsv numbers");
reg("slides", "ppt pptx odp key");
reg("archive", "zip rar 7z tar gz tgz bz2 xz iso cab");
reg(
  "code",
  "js mjs cjs ts tsx jsx json jsonc html htm css scss less py rb rs go c h cpp hpp cc cs java kt kts swift sh bash zsh bat cmd ps1 lua luau sql yml yaml toml xml php dart vue svelte",
);
reg("text", "txt md markdown log ini cfg conf env");
reg("exe", "exe msi dll apk dmg deb rpm com scr");

const ICON_BY_KIND: Record<FileKind, IconName> = {
  image: "image",
  video: "video",
  audio: "audio",
  pdf: "pdf",
  doc: "doc",
  sheet: "sheet",
  slides: "slides",
  archive: "archive",
  code: "code",
  text: "text",
  exe: "exe",
  other: "file",
};

export interface FileTypeInfo {
  kind: FileKind;
  icon: IconName;
  /** class suffix for colour: `.kind-${kind}` */
  className: string;
}

function kindFromMime(mime: string): FileKind | null {
  const m = mime.toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  if (m === "application/pdf") return "pdf";
  if (m === "application/json" || m.includes("javascript") || m.includes("xml")) return "code";
  if (m.startsWith("text/")) return "text";
  if (m.includes("wordprocessingml") || m === "application/msword") return "doc";
  if (m.includes("spreadsheetml") || m === "application/vnd.ms-excel") return "sheet";
  if (m.includes("presentationml") || m === "application/vnd.ms-powerpoint") return "slides";
  if (m.includes("zip") || m.includes("rar") || m.includes("tar") || m.includes("compressed")) {
    return "archive";
  }
  if (m.includes("msdownload") || m.includes("msi") || m.includes("android.package")) return "exe";
  return null;
}

export function extOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function fileType(path: string, mime?: string | null): FileTypeInfo {
  const ext = extOf(path);
  const kind = EXT_KIND[ext] ?? (mime ? kindFromMime(mime) : null) ?? "other";
  return { kind, icon: ICON_BY_KIND[kind], className: `kind-${kind}` };
}

/** The daemon's `/files/preview` route can serve this file inline. */
export function canPreview(path: string, mime?: string | null): boolean {
  const ext = extOf(path);
  if (ext === "csv" || ext === "tsv") return true;
  const { kind } = fileType(path, mime);
  return kind === "image" || kind === "video" || kind === "audio" || kind === "pdf" || kind === "code" || kind === "text";
}

/** Drive usually renders a `thumbnailLink` for these kinds; skip the round-trip otherwise. */
export function canThumb(path: string, mime?: string | null): boolean {
  const { kind } = fileType(path, mime);
  return kind === "image" || kind === "video" || kind === "pdf" || kind === "doc" || kind === "sheet" || kind === "slides";
}

/** Preview viewer mode: text/code/csv render as text, everything else uses its media tag. */
export function viewerKind(path: string, mime?: string | null): "image" | "video" | "audio" | "pdf" | "text" | "none" {
  const ext = extOf(path);
  const { kind } = fileType(path, mime);
  if (kind === "image") return "image";
  if (kind === "video") return "video";
  if (kind === "audio") return "audio";
  if (kind === "pdf") return "pdf";
  if (kind === "code" || kind === "text" || ext === "csv" || ext === "tsv") return "text";
  return "none";
}
