// language: TypeScript, file: web/src/components/DriveView.tsx
// folders are virtual (derived from file paths + explicit empty folders), so browsing is
// pure client-side; renames and deletes hit the daemon
import { useMemo, useState } from "react";
import {
  type Account,
  type FileEntry,
  downloadUrl,
  formatBytes,
  previewUrl,
  thumbUrl,
} from "../api.ts";
import { canPreview, canThumb, fileType } from "../filetypes.ts";
import { useLang, useT } from "../i18n.ts";
import { Icon } from "./Icon.tsx";
import { PreviewModal } from "./PreviewModal.tsx";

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

type SortKey = "name" | "date" | "size";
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
  const [layout, setLayout] = useState<Layout>("list");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  const [filterAccount, setFilterAccount] = useState("all");
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [preview, setPreview] = useState<FileEntry | null>(null);

  const dateFmt = useMemo(
    () =>
      new Intl.DateTimeFormat(lang === "pt" ? "pt-BR" : "en", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }),
    [lang],
  );

  const cwdPath = "/" + cwd.join("/");
  const prefix = cwdPath === "/" ? "/" : cwdPath + "/";
  const query = search.trim().toLowerCase();

  const rows = useMemo<Row[]>(() => {
    const visible = files.filter(
      (f) => filterAccount === "all" || f.account === filterAccount,
    );

    if (mode === "recent" || query) {
      const matched = visible.filter(
        (f) => !query || f.path.toLowerCase().includes(query),
      );
      return matched
        .map((f) => ({ kind: "file" as const, file: f }))
        .sort((a, b) => {
          const av = a.file;
          const bv = b.file;
          const cmp =
            sort.key === "name"
              ? av.path.localeCompare(bv.path)
              : sort.key === "size"
                ? av.size - bv.size
                : av.createdAt - bv.createdAt;
          return cmp * sort.dir;
        });
    }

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
      .sort((a, b) => {
        const cmp =
          sort.key === "name"
            ? a.path.localeCompare(b.path)
            : sort.key === "size"
              ? a.size - b.size
              : a.createdAt - b.createdAt;
        return cmp * sort.dir;
      })
      .map((f) => ({ kind: "file" as const, file: f }));
    return [...foldersRows, ...fileRows];
  }, [files, folders, prefix, query, mode, filterAccount, sort]);

  const fileSiblings = useMemo(
    () => rows.filter((r): r is { kind: "file"; file: FileEntry } => r.kind === "file").map((r) => r.file),
    [rows],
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

      {mode === "browse" && !query && (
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

      {query && <p className="muted small">{t("searchResults", { n: rows.length, q: search })}</p>}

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
            {query
              ? t("nothingMatches")
              : mode === "recent"
                ? t("recentEmpty")
                : t("emptyDrive")}
          </p>
          {!query && (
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
            {rows.map((row) => {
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
                query || mode === "recent" ? row.file.path : row.file.path.slice(prefix.length);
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
                      <span className="file-name-text">{displayName}</span>
                      {row.file.version > 1 && <span className="badge">v{row.file.version}</span>}
                    </button>
                  </td>
                  <td>
                    <span className="chip">{row.file.account}</span>
                  </td>
                  <td className="muted">{dateFmt.format(row.file.createdAt)}</td>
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
          {rows.map((row) =>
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
                    {query || mode === "recent" ? row.file.path : row.file.path.slice(prefix.length)}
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
