// language: TypeScript, file: web/src/components/DriveView.tsx
// folders are virtual (derived from file paths + explicit empty folders), so browsing is
// pure client-side; renames and deletes hit the daemon
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type Account,
  type FileEntry,
  downloadUrl,
  formatBytes,
  previewUrl,
  thumbUrl,
} from "../api.ts";
import { type FileKind, canPreview, canThumb, fileType } from "../filetypes.ts";
import { LANG_LOCALE, type StringKey, useLang, useT } from "../i18n.ts";
import {
  effectiveDate,
  highlightParts,
  indexFiles,
  isEmptyQuery,
  matchesQuery,
  parseQuery,
  relevanceScore,
} from "../search.ts";
import { Icon } from "./Icon.tsx";
import { PreviewModal } from "./PreviewModal.tsx";

const RESULT_PAGE = 300;
const PAGE_JUMP = 300;

const SIZE_FILTERS: Record<string, { min?: number; max?: number }> = {
  all: {},
  small: { max: 1024 * 1024 - 1 },
  medium: { min: 1024 * 1024, max: 100 * 1024 * 1024 },
  large: { min: 100 * 1024 * 1024 + 1 },
  huge: { min: 1024 ** 3 },
};

function dateFloor(key: string): number | undefined {
  const now = new Date();
  switch (key) {
    case "today":
      return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    case "7d":
      return Date.now() - 7 * 86_400_000;
    case "30d":
      return Date.now() - 30 * 86_400_000;
    case "90d":
      return Date.now() - 90 * 86_400_000;
    case "year":
      return new Date(now.getFullYear(), 0, 1).getTime();
    default:
      return undefined;
  }
}

function Highlight({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return <>{text}</>;
  return (
    <>
      {highlightParts(text, terms).map((p, i) =>
        p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>,
      )}
    </>
  );
}

const FILTER_KINDS: FileKind[] = [
  "image",
  "video",
  "audio",
  "pdf",
  "doc",
  "sheet",
  "slides",
  "archive",
  "code",
  "text",
  "exe",
  "other",
];

const KIND_LABEL: Record<FileKind, StringKey> = {
  image: "kindImage",
  video: "kindVideo",
  audio: "kindAudio",
  pdf: "kindPdf",
  doc: "kindDoc",
  sheet: "kindSheet",
  slides: "kindSlides",
  archive: "kindArchive",
  code: "kindCode",
  text: "kindText",
  exe: "kindExe",
  other: "kindOther",
};

function loadLayout(): Layout {
  try {
    return localStorage.getItem("dp.layout") === "grid" ? "grid" : "list";
  } catch {
    return "list";
  }
}

function loadSort(): { key: SortKey; dir: 1 | -1 } {
  try {
    const raw = localStorage.getItem("dp.sort");
    if (raw) {
      const parsed = JSON.parse(raw) as { key?: string; dir?: number };
      if (
        (parsed.key === "name" ||
          parsed.key === "date" ||
          parsed.key === "size" ||
          parsed.key === "relevance") &&
        (parsed.dir === 1 || parsed.dir === -1)
      ) {
        return { key: parsed.key, dir: parsed.dir };
      }
    }
  } catch {
    // fall through to the default
  }
  return { key: "name", dir: 1 };
}

/** Grid thumbnail: tries the daemon proxy and falls back to the type icon on 404/error. */
function GridThumb({ file }: { file: FileEntry }) {
  const type = fileType(file.path, file.mime);
  const [failed, setFailed] = useState(false);
  const tryThumb = canThumb(file.path, file.mime) && !failed;
  return (
    <span className="grid-thumb-wrap">
      <span className={`grid-thumb-icon ${type.className}`}>
        <Icon name={type.icon} size={34} />
      </span>
      {tryThumb && (
        <img
          className="grid-thumb"
          src={thumbUrl(file.path, 256)}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

interface Props {
  files: FileEntry[];
  folders: string[];
  cwd: string[];
  setCwd: (segments: string[]) => void;
  search: string;
  accounts: Account[];
  onDelete: (file: FileEntry) => void;
  onRename: (file: FileEntry) => void;
  onFolderRename: (folderPath: string) => void;
  onFolderDelete: (folderPath: string) => void;
  onDropFiles: (file: File) => void;
  onNewFolder: () => void;
  onUploadFile: () => void;
  mode?: "browse" | "recent";
}

type SortKey = "name" | "date" | "size" | "relevance";
type Layout = "list" | "grid";

interface FolderInfo {
  name: string;
  count: number;
  bytes: number;
  modified: number;
  /** explicit folder row (no files yet) */
  virtual?: boolean;
}

type Row =
  | { kind: "folder"; info: FolderInfo }
  | { kind: "file"; file: FileEntry };

export function DriveView({
  files,
  folders,
  cwd,
  setCwd,
  search,
  accounts,
  onDelete,
  onRename,
  onFolderRename,
  onFolderDelete,
  onDropFiles,
  onNewFolder,
  onUploadFile,
  mode = "browse",
}: Props) {
  const t = useT();
  const lang = useLang();
  const [over, setOver] = useState(false);
  const [layout, setLayout] = useState<Layout>(loadLayout);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>(loadSort);
  const [filterAccount, setFilterAccount] = useState("all");
  const [kindFilter, setKindFilter] = useState<FileKind | "all">("all");
  const [sizeFilter, setSizeFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("all");
  const [limit, setLimit] = useState(RESULT_PAGE);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [preview, setPreview] = useState<FileEntry | null>(null);
  const wasSearching = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem("dp.layout", layout);
    } catch {
      // private mode: layout just won't persist
    }
  }, [layout]);

  useEffect(() => {
    try {
      localStorage.setItem("dp.sort", JSON.stringify(sort));
    } catch {
      // private mode: sort just won't persist
    }
  }, [sort]);

  useEffect(() => {
    setLimit(RESULT_PAGE);
  }, [search, kindFilter, sizeFilter, dateFilter, filterAccount, mode]);

  // starting a search switches the default name-asc order to relevance; clearing it
  // returns to name-asc so browsing stays predictable
  const searchActive = search.trim().length > 0;
  useEffect(() => {
    if (searchActive && !wasSearching.current) {
      setSort((s) => (s.key === "name" && s.dir === 1 ? { key: "relevance", dir: -1 } : s));
    } else if (!searchActive && wasSearching.current) {
      setSort((s) => (s.key === "relevance" ? { key: "name", dir: 1 } : s));
    }
    wasSearching.current = searchActive;
  }, [searchActive]);

  const dateFmt = useMemo(
    () =>
      new Intl.DateTimeFormat(LANG_LOCALE[lang], {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }),
    [lang],
  );

  const cwdPath = "/" + cwd.join("/");
  const prefix = cwdPath === "/" ? "/" : cwdPath + "/";
  const searching = search.trim().length > 0;
  const flat = mode === "recent" || searching;
  const parsed = useMemo(() => parseQuery(search), [search]);
  const index = useMemo(() => indexFiles(files), [files]);
  const filtersActive = kindFilter !== "all" || sizeFilter !== "all" || dateFilter !== "all";
  const sortKey: SortKey = sort.key === "relevance" && !searching ? "name" : sort.key;

  const rows = useMemo<Row[]>(() => {
    const compare = (av: FileEntry, bv: FileEntry): number => {
      const cmp =
        sortKey === "name"
          ? av.path.localeCompare(bv.path)
          : sortKey === "size"
            ? av.size - bv.size
            : sortKey === "date"
              ? effectiveDate(av) - effectiveDate(bv)
              : 0;
      return cmp * sort.dir;
    };

    if (flat) {
      const sizeBounds = SIZE_FILTERS[sizeFilter] ?? {};
      const since = dateFloor(dateFilter);
      const matched = index.filter((ix) => {
        const f = ix.file;
        if (filterAccount !== "all" && f.account !== filterAccount) return false;
        if (searching && !isEmptyQuery(parsed) && !matchesQuery(ix, parsed)) return false;
        if (kindFilter !== "all" && ix.kind !== kindFilter) return false;
        if (sizeBounds.min !== undefined && f.size < sizeBounds.min) return false;
        if (sizeBounds.max !== undefined && f.size > sizeBounds.max) return false;
        if (since !== undefined && ix.ed < since) return false;
        return true;
      });
      if (searching && sortKey === "relevance") {
        const scored = matched.map((ix) => ({ ix, score: relevanceScore(ix, parsed) }));
        scored.sort((a, b) => {
          const d = (a.score - b.score) * sort.dir;
          return d !== 0 ? d : a.ix.np.localeCompare(b.ix.np) * sort.dir;
        });
        return scored.map(({ ix }) => ({ kind: "file" as const, file: ix.file }));
      }
      return matched
        .map((ix) => ({ kind: "file" as const, file: ix.file }))
        .sort((a, b) => compare(a.file, b.file));
    }

    const visible = files.filter(
      (f) => filterAccount === "all" || f.account === filterAccount,
    );

    const folderMap = new Map<string, FolderInfo>();
    const direct: FileEntry[] = [];
    for (const f of visible) {
      if (!f.path.startsWith(prefix)) continue;
      const segments = f.path.slice(prefix.length).split("/");
      if (segments.length > 1) {
        const info = folderMap.get(segments[0]) ?? {
          name: segments[0],
          count: 0,
          bytes: 0,
          modified: 0,
        };
        info.count += 1;
        info.bytes += f.size;
        info.modified = Math.max(info.modified, f.createdAt);
        folderMap.set(segments[0], info);
      } else {
        direct.push(f);
      }
    }

    // explicit folders (including empty ones) live in the index, not in file paths
    if (filterAccount === "all") {
      for (const folder of folders) {
        if (!folder.startsWith(prefix)) continue;
        const seg = folder.slice(prefix.length).split("/")[0];
        if (!seg || folderMap.has(seg)) continue;
        folderMap.set(seg, { name: seg, count: 0, bytes: 0, modified: 0, virtual: true });
      }
    }

    const foldersRows: Row[] = [...folderMap.values()]
      .sort((a, b) => a.name.localeCompare(b.name) * sort.dir)
      .map((info) => ({ kind: "folder" as const, info }));
    const fileRows: Row[] = direct
      .sort(compare)
      .map((f) => ({ kind: "file" as const, file: f }));
    return [...foldersRows, ...fileRows];
  }, [
    files,
    folders,
    prefix,
    flat,
    searching,
    index,
    parsed,
    filterAccount,
    kindFilter,
    sizeFilter,
    dateFilter,
    sort,
    sortKey,
  ]);

  const totalRows = rows.length;
  const shownRows = flat ? rows.slice(0, limit) : rows;
  const remainingRows = totalRows - shownRows.length;

  const fileSiblings = useMemo(
    () =>
      (flat ? rows.slice(0, limit) : rows)
        .filter((r): r is { kind: "file"; file: FileEntry } => r.kind === "file")
        .map((r) => r.file),
    [rows, limit, flat],
  );

  const openPreview = (file: FileEntry) => {
    setMenuFor(null);
    setPreview(file);
  };

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: 1 }));

  const arrow = (key: SortKey) => (sort.key === key ? (sort.dir === 1 ? "↑" : "↓") : "");

  const copyPath = async (path: string) => {
    await navigator.clipboard.writeText(path);
    setCopiedPath(path);
    window.setTimeout(() => setCopiedPath(null), 1500);
    setMenuFor(null);
  };

  const title =
    mode === "recent" ? t("recent") : cwd.length > 0 ? cwd[cwd.length - 1] : t("myDrive");

  return (
    <section
      className={`drive ${over ? "over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        for (const f of Array.from(e.dataTransfer.files)) onDropFiles(f);
      }}
    >
      <div className="toolbar">
        <h1>{title}</h1>
        <div className="toolbar-actions">
          <select
            className="select"
            value={filterAccount}
            onChange={(e) => setFilterAccount(e.target.value)}
            title={t("filterAccount")}
          >
            <option value="all">{t("allAccounts")}</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.email}>
                {a.email}
              </option>
            ))}
          </select>
          <div className="seg">
            <button
              className={`seg-btn ${layout === "list" ? "active" : ""}`}
              title={t("viewList")}
              onClick={() => setLayout("list")}
            >
              <Icon name="list" />
            </button>
            <button
              className={`seg-btn ${layout === "grid" ? "active" : ""}`}
              title={t("viewGrid")}
              onClick={() => setLayout("grid")}
            >
              <Icon name="grid" />
            </button>
          </div>
        </div>
      </div>

      {flat && (
        <div className="filter-bar" role="group" aria-label={t("filtersLabel")}>
          <select
            className="select"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as FileKind | "all")}
            title={t("filterKind")}
          >
            <option value="all">{t("allTypes")}</option>
            {FILTER_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(KIND_LABEL[k])}
              </option>
            ))}
          </select>
          <select
            className="select"
            value={sizeFilter}
            onChange={(e) => setSizeFilter(e.target.value)}
            title={t("filterSize")}
          >
            <option value="all">{t("allSizes")}</option>
            <option value="small">{t("sizeSmall")}</option>
            <option value="medium">{t("sizeMedium")}</option>
            <option value="large">{t("sizeLarge")}</option>
            <option value="huge">{t("sizeHuge")}</option>
          </select>
          <select
            className="select"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            title={t("filterDate")}
          >
            <option value="all">{t("allDates")}</option>
            <option value="today">{t("dateToday")}</option>
            <option value="7d">{t("date7d")}</option>
            <option value="30d">{t("date30d")}</option>
            <option value="90d">{t("date90d")}</option>
            <option value="year">{t("dateYear")}</option>
          </select>
          {filtersActive && (
            <button
              className="btn ghost tiny"
              onClick={() => {
                setKindFilter("all");
                setSizeFilter("all");
                setDateFilter("all");
              }}
            >
              <Icon name="x" size={12} /> {t("clearFilters")}
            </button>
          )}
          <span className="muted small filter-count">
            {t("showingResults", { shown: shownRows.length, total: totalRows })}
          </span>
          <span className="filter-spacer" />
          <label className="sort-wrap" title={t("sortBy")}>
            <span className="muted small">{t("sortBy")}</span>
            <select
              className="select"
              value={sortKey}
              onChange={(e) => {
                const key = e.target.value as SortKey;
                setSort((s) => ({ key, dir: key === "relevance" ? -1 : s.dir }));
              }}
            >
              {searching && <option value="relevance">{t("sortRelevance")}</option>}
              <option value="name">{t("sortName")}</option>
              <option value="date">{t("sortDate")}</option>
              <option value="size">{t("sortSize")}</option>
            </select>
            <button
              className="icon-btn"
              title={t("sortDir")}
              onClick={() => setSort((s) => ({ ...s, dir: s.dir === 1 ? -1 : 1 }))}
            >
              {sort.dir === 1 ? "↑" : "↓"}
            </button>
          </label>
        </div>
      )}

      {mode === "browse" && !searching && (
        <nav className="crumbs">
          <button className="crumb" onClick={() => setCwd([])}>
            {t("myDrive")}
          </button>
          {cwd.map((seg, i) => (
            <span key={`${seg}-${i}`} className="crumb-wrap">
              <Icon name="chevron-right" size={12} />
              <button className="crumb" onClick={() => setCwd(cwd.slice(0, i + 1))}>
                {seg}
              </button>
            </span>
          ))}
        </nav>
      )}

      {searching && (
        <p className="muted small">
          {t("searchResults", { n: totalRows, q: search })}
          {remainingRows > 0
            ? ` · ${t("showingResults", { shown: shownRows.length, total: totalRows })}`
            : ""}
        </p>
      )}

      {over && (
        <div className="drop-overlay">
          <Icon name="upload" size={28} />
          {t("dropToUpload")}
        </div>
      )}

      {rows.length === 0 ? (
        <div className="empty-state">
          <Icon name={mode === "recent" ? "clock" : "drive"} size={40} />
          <p>
            {searching || filtersActive
              ? t("nothingMatches")
              : mode === "recent"
                ? t("recentEmpty")
                : t("emptyDrive")}
          </p>
          {!searching && (
            <button className="btn ghost" onClick={onUploadFile}>
              <Icon name="upload" /> {t("uploadFile")}
            </button>
          )}
        </div>
      ) : layout === "list" ? (
        <table className="file-table">
          <thead>
            <tr>
              <th className="th-name" onClick={() => toggleSort("name")}>
                {t("nameCol")} <span className="arrow">{arrow("name")}</span>
              </th>
              <th>{t("ownerCol")}</th>
              <th className="th-date" onClick={() => toggleSort("date")}>
                {t("modifiedCol")} <span className="arrow">{arrow("date")}</span>
              </th>
              <th className="th-size" onClick={() => toggleSort("size")}>
                {t("sizeCol")} <span className="arrow">{arrow("size")}</span>
              </th>
              <th className="th-actions">{t("actionsCol")}</th>
            </tr>
          </thead>
          <tbody>
            {shownRows.map((row) => {
              if (row.kind === "folder") {
                const folderPath = `${cwdPath === "/" ? "" : cwdPath}/${row.info.name}`;
                const menuKey = `d:${row.info.name}`;
                return (
                  <tr
                    key={menuKey}
                    className="file-row folder"
                    onClick={() => setCwd([...cwd, row.info.name])}
                  >
                    <td className="cell-name">
                      <span className="file-icon folder">
                        <Icon name="folder" />
                      </span>{" "}
                      {row.info.name}
                    </td>
                    <td className="muted">—</td>
                    <td className="muted">
                      {row.info.modified ? dateFmt.format(row.info.modified) : "—"}
                    </td>
                    <td className="muted">{formatBytes(row.info.bytes)}</td>
                    <td className="cell-actions" onClick={(e) => e.stopPropagation()}>
                      <span className="muted small">{t("filesCount", { n: row.info.count })}</span>
                      <div className="row-menu-wrap">
                        <button
                          className="icon-btn"
                          title={t("actionsCol")}
                          onClick={() => setMenuFor(menuFor === menuKey ? null : menuKey)}
                        >
                          <Icon name="dots" />
                        </button>
                        {menuFor === menuKey && (
                          <>
                            <div className="menu-backdrop" onClick={() => setMenuFor(null)} />
                            <div className="menu right">
                              <button
                                className="menu-item"
                                onClick={() => {
                                  setMenuFor(null);
                                  onFolderRename(folderPath);
                                }}
                              >
                                <Icon name="pencil" /> {t("folderRename")}
                              </button>
                              <button
                                className="menu-item danger"
                                onClick={() => {
                                  setMenuFor(null);
                                  onFolderDelete(folderPath);
                                }}
                              >
                                <Icon name="trash" /> {t("folderDelete")}
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              }
              const menuKey = `f:${row.file.path}`;
              const type = fileType(row.file.path, row.file.mime);
              const previewable = canPreview(row.file.path, row.file.mime);
              const displayName =
                searching || mode === "recent"
                  ? row.file.path
                  : row.file.path.slice(prefix.length);
              return (
                <tr key={menuKey} className="file-row">
                  <td className="cell-name" title={row.file.path}>
                    <button
                      className="file-name-btn"
                      onClick={() => openPreview(row.file)}
                      title={t("preview")}
                    >
                      <span className={`file-icon ${type.className}`}>
                        <Icon name={type.icon} />
                      </span>
                      <span className="file-name-text">
                        <Highlight text={displayName} terms={parsed.rawTerms} />
                      </span>
                      {row.file.version > 1 && <span className="badge">v{row.file.version}</span>}
                    </button>
                  </td>
                  <td>
                    <span className="chip">{row.file.account}</span>
                  </td>
                  <td className="muted">{dateFmt.format(effectiveDate(row.file))}</td>
                  <td className="muted">{formatBytes(row.file.size)}</td>
                  <td className="cell-actions">
                    {copiedPath === row.file.path && <span className="copied">✓</span>}
                    <button
                      className="icon-btn"
                      title={t("preview")}
                      onClick={() => openPreview(row.file)}
                    >
                      <Icon name="eye" />
                    </button>
                    <a
                      className="icon-btn"
                      href={downloadUrl(row.file.path)}
                      download
                      title={t("download")}
                    >
                      <Icon name="download" />
                    </a>
                    <div className="row-menu-wrap">
                      <button
                        className="icon-btn"
                        title={t("actionsCol")}
                        onClick={() => setMenuFor(menuFor === menuKey ? null : menuKey)}
                      >
                        <Icon name="dots" />
                      </button>
                      {menuFor === menuKey && (
                        <>
                          <div className="menu-backdrop" onClick={() => setMenuFor(null)} />
                          <div className="menu right">
                            <button className="menu-item" onClick={() => openPreview(row.file)}>
                              <Icon name="eye" /> {t("preview")}
                            </button>
                            {previewable && (
                              <a
                                className="menu-item"
                                href={previewUrl(row.file.path)}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => setMenuFor(null)}
                              >
                                <Icon name="external" /> {t("openInBrowser")}
                              </a>
                            )}
                            <a className="menu-item" href={downloadUrl(row.file.path)} download>
                              <Icon name="download" /> {t("download")}
                            </a>
                            <button
                              className="menu-item"
                              onClick={() => {
                                setMenuFor(null);
                                onRename(row.file);
                              }}
                            >
                              <Icon name="pencil" /> {t("rename")}
                            </button>
                            <button className="menu-item" onClick={() => void copyPath(row.file.path)}>
                              <Icon name="copy" /> {t("copyPath")}
                            </button>
                            <button
                              className="menu-item danger"
                              onClick={() => {
                                setMenuFor(null);
                                onDelete(row.file);
                              }}
                            >
                              <Icon name="trash" /> {t("deleteFile")}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <div className="file-grid">
          {shownRows.map((row) =>
            row.kind === "folder" ? (
              <button
                key={`d:${row.info.name}`}
                className="grid-card folder"
                onClick={() => setCwd([...cwd, row.info.name])}
              >
                <span className="grid-icon folder">
                  <Icon name="folder" size={28} />
                </span>
                <span className="grid-name">{row.info.name}</span>
                <span className="grid-meta">{t("filesCount", { n: row.info.count })}</span>
              </button>
            ) : (
              <div key={`f:${row.file.path}`} className="grid-card file-card">
                <button
                  className="grid-open"
                  onClick={() => openPreview(row.file)}
                  title={t("preview")}
                >
                  <GridThumb file={row.file} />
                  <span className="grid-name" title={row.file.path}>
                    <Highlight
                      text={
                        searching || mode === "recent"
                          ? row.file.path
                          : row.file.path.slice(prefix.length)
                      }
                      terms={parsed.rawTerms}
                    />
                  </span>
                  <span className="grid-meta">
                    {formatBytes(row.file.size)} · {row.file.account}
                  </span>
                </button>
                <div className="grid-actions">
                  <button
                    className="icon-btn"
                    title={t("preview")}
                    onClick={() => openPreview(row.file)}
                  >
                    <Icon name="eye" />
                  </button>
                  {canPreview(row.file.path, row.file.mime) && (
                    <a
                      className="icon-btn"
                      href={previewUrl(row.file.path)}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={t("openInBrowser")}
                    >
                      <Icon name="external" />
                    </a>
                  )}
                  <a className="icon-btn" href={downloadUrl(row.file.path)} download title={t("download")}>
                    <Icon name="download" />
                  </a>
                  <button className="icon-btn" title={t("rename")} onClick={() => onRename(row.file)}>
                    <Icon name="pencil" />
                  </button>
                  <button className="icon-btn danger" title={t("deleteFile")} onClick={() => onDelete(row.file)}>
                    <Icon name="trash" />
                  </button>
                </div>
              </div>
            ),
          )}
          <button className="grid-card new-folder" onClick={onNewFolder}>
            <Icon name="plus" size={24} />
            <span className="grid-name">{t("newFolder")}</span>
          </button>
        </div>
      )}

      {remainingRows > 0 && (
        <div className="load-more">
          <button className="btn ghost" onClick={() => setLimit((n) => n + PAGE_JUMP)}>
            {t("loadMore", { n: remainingRows })}
          </button>
        </div>
      )}

      {preview && (
        <PreviewModal
          file={preview}
          siblings={fileSiblings}
          onSelect={setPreview}
          onClose={() => setPreview(null)}
        />
      )}
    </section>
  );
}
