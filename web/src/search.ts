// language: TypeScript, file: web/src/search.ts
// Pool search: accent-insensitive, multi-term AND, glob (*.txt, foto-??.jpg, *.{png,jpg}),
// exclusions (-tmp, -*.bak) and Drive-style operators (type:, ext:, size:, after:, before:,
// account:, in:). Pure functions so scripts/smoke.ts exercises the exact code the UI runs.
import { fileType, type FileKind } from "./filetypes.ts";

export interface SearchableFile {
  path: string;
  mime: string | null;
  size: number;
  account: string;
  createdAt: number;
  modifiedAt?: number;
}

export interface IndexedFile<T extends SearchableFile = SearchableFile> {
  file: T;
  /** lowercased, accent-stripped full path (with leading /) */
  np: string;
  /** lowercased, accent-stripped basename */
  nb: string;
  /** full path without the leading slash, for path globs like `pasta/*.pdf` */
  npRel: string;
  /** effective timestamp: modifiedAt when the daemon sent one, else createdAt */
  ed: number;
  kind: FileKind;
  accountLower: string;
}

export interface CompiledGlob {
  re: RegExp;
  /** true when the pattern contains "/" and must match the whole path instead of the name */
  fullPath: boolean;
}

export interface ParsedQuery {
  terms: string[];
  globs: CompiledGlob[];
  notTerms: string[];
  notGlobs: CompiledGlob[];
  kinds: FileKind[];
  minSize?: number;
  maxSize?: number;
  after?: number;
  before?: number;
  accounts: string[];
  inFolder?: string;
  /** raw text terms (not normalized) for highlighting */
  rawTerms: string[];
}

const KIND_ALIASES: Record<string, FileKind> = {
  image: "image", imagem: "image", imagen: "image", foto: "image", photo: "image", img: "image", picture: "image",
  video: "video", filme: "video", movie: "video",
  audio: "audio", music: "audio", musica: "audio", musique: "audio", som: "audio", son: "audio",
  pdf: "pdf",
  doc: "doc", documento: "doc", document: "doc", word: "doc", docx: "doc",
  sheet: "sheet", planilha: "sheet", hoja: "sheet", feuille: "sheet", spreadsheet: "sheet", excel: "sheet", xls: "sheet",
  slides: "slides", apresentacao: "slides", presentacion: "slides", presentation: "slides", powerpoint: "slides", ppt: "slides",
  archive: "archive", zip: "archive", compactado: "archive", comprimido: "archive", rar: "archive", "7z": "archive",
  code: "code", codigo: "code", source: "code",
  text: "text", texto: "text", texte: "text", txt: "text",
  exe: "exe", executavel: "exe", ejecutable: "exe", executable: "exe", app: "exe",
  other: "other", outro: "other", otro: "other", autre: "other",
};

export function normalizeSearch(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function effectiveDate(file: { createdAt: number; modifiedAt?: number }): number {
  return file.modifiedAt ?? file.createdAt;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function globToRegexSource(glob: string): string {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else if (c === "{") {
      const close = glob.indexOf("}", i);
      if (close > i) {
        const alts = glob.slice(i + 1, close).split(",").map(escapeRegex);
        out += `(?:${alts.join("|")})`;
        i = close;
      } else out += "\\{";
    } else out += escapeRegex(c);
  }
  return out;
}

function compileGlob(token: string): CompiledGlob {
  const norm = normalizeSearch(token);
  const fullPath = norm.includes("/");
  const cleaned = fullPath ? norm.replace(/^\/+/, "") : norm;
  return { re: new RegExp(`^${globToRegexSource(cleaned)}$`), fullPath };
}

const SIZE_UNITS: Record<string, number> = {
  "": 1, b: 1,
  k: 1024, kb: 1024, kib: 1024,
  m: 1024 ** 2, mb: 1024 ** 2, mib: 1024 ** 2,
  g: 1024 ** 3, gb: 1024 ** 3, gib: 1024 ** 3,
  t: 1024 ** 4, tb: 1024 ** 4, tib: 1024 ** 4,
  mo: 1024 ** 2, go: 1024 ** 3, to: 1024 ** 4,
};

export function parseSize(input: string): number | null {
  const m = /^(\d+(?:[.,]\d+)?)\s*([a-z]*)$/i.exec(input.trim());
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  const unit = SIZE_UNITS[m[2].toLowerCase()];
  if (!Number.isFinite(n) || unit === undefined) return null;
  return Math.round(n * unit);
}

function parseSizeOp(value: string): { min?: number; max?: number } | null {
  const range = /^(.+?)\.\.(.+)$/.exec(value);
  if (range) {
    const a = parseSize(range[1]);
    const b = parseSize(range[2]);
    if (a === null || b === null) return null;
    return { min: Math.min(a, b), max: Math.max(a, b) };
  }
  const op = /^(>=|<=|>|<)(.+)$/.exec(value);
  if (op) {
    const n = parseSize(op[2]);
    if (n === null) return null;
    if (op[1] === ">") return { min: n + 1 };
    if (op[1] === ">=") return { min: n };
    if (op[1] === "<") return { max: n - 1 };
    return { max: n };
  }
  const bare = parseSize(value);
  return bare === null ? null : { min: bare };
}

/**
 * Date operators, UTC: YYYY, YYYY-MM, YYYY-MM-DD, or a relative `Nd` (N days ago).
 * The returned instant is the boundary: `after:` keeps `>= boundary` (inclusive),
 * `before:` keeps `< boundary` (so before:2025-01-01 is strictly older than Jan 1 2025).
 */
function parseDateOp(value: string): number | null {
  const v = value.trim().toLowerCase();
  const rel = /^(\d+)d$/.exec(v);
  if (rel) {
    const days = Number(rel[1]);
    if (!Number.isFinite(days) || days <= 0) return null;
    return Date.now() - days * 86_400_000;
  }
  const ymd = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(v);
  if (!ymd) return null;
  const year = Number(ymd[1]);
  const month = ymd[2] ? Number(ymd[2]) : 1;
  const day = ymd[3] ? Number(ymd[3]) : 1;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const start = Date.UTC(year, month - 1, day);
  return Number.isFinite(start) ? start : null;
}

export function parseQuery(input: string): ParsedQuery {
  const q: ParsedQuery = {
    terms: [],
    globs: [],
    notTerms: [],
    notGlobs: [],
    kinds: [],
    accounts: [],
    rawTerms: [],
  };
  const text = (input ?? "").trim();
  if (!text) return q;

  const tokens: { value: string; quoted: boolean }[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[1] !== undefined) {
      const v = m[1].trim();
      if (v) tokens.push({ value: v, quoted: true });
    } else {
      const v = m[2].replace(/^"+|"+$/g, "");
      if (v) tokens.push({ value: v, quoted: false });
    }
  }

  for (const { value, quoted } of tokens) {
    let token = value;
    let negated = false;
    if (token.startsWith("-") && token.length > 1) {
      negated = true;
      token = token.slice(1);
    }

    if (!negated && !quoted) {
      const op = /^([a-zA-Z_]+):(.+)$/.exec(token);
      if (op) {
        const key = normalizeSearch(op[1]);
        const val = op[2];
        if (key === "type" || key === "tipo" || key === "kind") {
          const mapped = val
            .split(",")
            .map((p) => KIND_ALIASES[normalizeSearch(p.trim())])
            .filter((k): k is FileKind => k !== undefined);
          if (mapped.length > 0) {
            for (const k of mapped) if (!q.kinds.includes(k)) q.kinds.push(k);
            continue;
          }
        } else if (key === "ext" || key === "extensao" || key === "extension") {
          const exts = val
            .split(",")
            .map((p) => normalizeSearch(p.trim()).replace(/^\*?\.?/, ""))
            .filter((p) => p.length > 0 && !/[\/{},]/.test(p));
          if (exts.length > 0) {
            // one brace-glob so ext:pdf,txt means "either", not "both"
            q.globs.push(compileGlob(`*.{${exts.join(",")}}`));
            continue;
          }
        } else if (key === "size" || key === "tamanho" || key === "tamano" || key === "taille") {
          const bounds = parseSizeOp(val);
          if (bounds) {
            if (bounds.min !== undefined) q.minSize = Math.max(q.minSize ?? 0, bounds.min);
            if (bounds.max !== undefined) q.maxSize = Math.min(q.maxSize ?? Infinity, bounds.max);
            continue;
          }
        } else if (key === "after" || key === "depois" || key === "despues" || key === "apres" || key === "from") {
          const at = parseDateOp(val);
          if (at !== null) {
            q.after = Math.max(q.after ?? 0, at);
            continue;
          }
        } else if (key === "before" || key === "antes" || key === "avant" || key === "to") {
          const at = parseDateOp(val);
          if (at !== null) {
            q.before = Math.min(q.before ?? Infinity, at);
            continue;
          }
        } else if (key === "account" || key === "conta" || key === "cuenta" || key === "compte") {
          q.accounts.push(normalizeSearch(val));
          continue;
        } else if (key === "in" || key === "em" || key === "en" || key === "folder" || key === "pasta" || key === "carpeta" || key === "dans" || key === "dossier") {
          const clean = normalizeSearch(val).replace(/\/+$/, "");
          q.inFolder = clean.startsWith("/") ? clean : `/${clean}`;
          continue;
        }
      }
    }

    if (!quoted && /[*?{]/.test(token)) {
      const glob = compileGlob(token);
      if (negated) q.notGlobs.push(glob);
      else q.globs.push(glob);
      continue;
    }
    const norm = normalizeSearch(token);
    if (!norm) continue;
    if (negated) {
      q.notTerms.push(norm);
    } else {
      q.rawTerms.push(token);
      q.terms.push(norm);
    }
  }
  return q;
}

export function isEmptyQuery(q: ParsedQuery): boolean {
  return (
    q.terms.length === 0 &&
    q.globs.length === 0 &&
    q.notTerms.length === 0 &&
    q.notGlobs.length === 0 &&
    q.kinds.length === 0 &&
    q.minSize === undefined &&
    q.maxSize === undefined &&
    q.after === undefined &&
    q.before === undefined &&
    q.accounts.length === 0 &&
    q.inFolder === undefined
  );
}

export function indexFiles<T extends SearchableFile>(files: T[]): IndexedFile<T>[] {
  return files.map((file) => {
    const np = normalizeSearch(file.path);
    const slash = np.lastIndexOf("/");
    return {
      file,
      np,
      nb: slash >= 0 ? np.slice(slash + 1) : np,
      npRel: np.startsWith("/") ? np.slice(1) : np,
      ed: effectiveDate(file),
      kind: fileType(file.path, file.mime).kind,
      accountLower: file.account.toLowerCase(),
    };
  });
}

function globMatches(g: CompiledGlob, ix: IndexedFile): boolean {
  return g.re.test(g.fullPath ? ix.npRel : ix.nb);
}

export function matchesQuery(ix: IndexedFile, q: ParsedQuery): boolean {
  for (const term of q.terms) {
    if (!ix.np.includes(term)) return false;
  }
  for (const term of q.notTerms) {
    if (ix.np.includes(term)) return false;
  }
  for (const g of q.globs) {
    if (!globMatches(g, ix)) return false;
  }
  for (const g of q.notGlobs) {
    if (globMatches(g, ix)) return false;
  }
  if (q.kinds.length > 0 && !q.kinds.includes(ix.kind)) return false;
  if (q.minSize !== undefined && ix.file.size < q.minSize) return false;
  if (q.maxSize !== undefined && ix.file.size > q.maxSize) return false;
  if (q.after !== undefined && ix.ed < q.after) return false;
  if (q.before !== undefined && ix.ed >= q.before) return false;
  if (q.accounts.length > 0 && !q.accounts.some((a) => ix.accountLower.includes(a))) return false;
  if (q.inFolder !== undefined) {
    if (ix.np !== q.inFolder && !ix.np.startsWith(`${q.inFolder}/`)) return false;
  }
  return true;
}

/** Higher is better: basename exact > basename prefix > basename substring > path hit. */
export function relevanceScore(ix: IndexedFile, q: ParsedQuery): number {
  let score = 0;
  for (const term of q.terms) {
    if (ix.nb === term) score += 120;
    else if (ix.nb.startsWith(term)) score += 70;
    else if (ix.nb.includes(term)) score += 45;
    else if (ix.np.includes(term)) score += 15;
  }
  for (const g of q.globs) {
    if (globMatches(g, ix)) score += g.fullPath ? 25 : 60;
  }
  if (q.inFolder !== undefined) {
    const slash = ix.np.lastIndexOf("/");
    const dir = slash <= 0 ? "/" : ix.np.slice(0, slash);
    if (dir === q.inFolder) score += 20;
    else if (ix.np.startsWith(`${q.inFolder}/`)) score += 5;
  }
  if (q.kinds.length > 0) score += 5;
  const depth = (ix.np.match(/\//g)?.length ?? 1) - 1;
  score += Math.max(0, 8 - depth);
  return score;
}

/** Split `text` into plain/highlighted pieces for the raw text terms (case-insensitive). */
export function highlightParts(text: string, rawTerms: string[]): { text: string; hit: boolean }[] {
  const usable = rawTerms.filter((t) => t.length > 0);
  if (usable.length === 0) return [{ text, hit: false }];
  const re = new RegExp(`(${usable.map(escapeRegex).join("|")})`, "gi");
  const parts: { text: string; hit: boolean }[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), hit: false });
    parts.push({ text: m[0], hit: true });
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (last < text.length) parts.push({ text: text.slice(last), hit: false });
  return parts;
}
