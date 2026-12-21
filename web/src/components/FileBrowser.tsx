// language: TypeScript, file: web/src/components/FileBrowser.tsx
import { useMemo, useRef, useState } from "react";
import { type FileEntry, downloadUrl, formatBytes } from "../api.ts";
import { useT } from "../i18n.ts";

interface Props {
  files: FileEntry[];
  cwd: string[];
  setCwd: (segments: string[]) => void;
  search: string;
  onDelete: (file: FileEntry) => void;
  onDropFiles: (file: File) => void;
}

interface FolderInfo {
  name: string;
  count: number;
  bytes: number;
}

export function FileBrowser({ files, cwd, setCwd, search, onDelete, onDropFiles }: Props) {
  const t = useT();
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const cwdPath = "/" + cwd.join("/");
  const prefix = cwdPath === "/" ? "/" : cwdPath + "/";
  const query = search.trim().toLowerCase();

  const { folders, entries } = useMemo(() => {
    if (query) return { folders: [] as FolderInfo[], entries: files.filter((f) => f.path.toLowerCase().includes(query)) };
    const folderMap = new Map<string, FolderInfo>();
    const direct: FileEntry[] = [];
    for (const f of files) {
      if (!f.path.startsWith(prefix)) continue;
      const rest = f.path.slice(prefix.length);
      const segments = rest.split("/");
      if (segments.length > 1) {
        const info = folderMap.get(segments[0]) ?? { name: segments[0], count: 0, bytes: 0 };
        info.count += 1;
        info.bytes += f.size;
        folderMap.set(segments[0], info);
      } else {
        direct.push(f);
      }
    }
    return {
      folders: [...folderMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
      entries: direct.sort((a, b) => a.path.localeCompare(b.path)),
    };
  }, [files, prefix, query]);

  const nothing = folders.length === 0 && entries.length === 0;

  return (
    <section
      className={`browser ${over ? "over" : ""}`}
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
      <div className="browser-head">
        <nav className="crumbs">
          <button className="link" onClick={() => setCwd([])}>
            /
          </button>
          {cwd.map((seg, i) => (
            <span key={i}>
              <button className="link" onClick={() => setCwd(cwd.slice(0, i + 1))}>
                {seg}
              </button>
              <span className="muted">/</span>
            </span>
          ))}
        </nav>
        <button className="btn ghost" onClick={() => inputRef.current?.click()}>
          {t("uploadFiles")}
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            for (const f of Array.from(e.target.files ?? [])) onDropFiles(f);
            e.target.value = "";
          }}
        />
      </div>

      {query && (
        <p className="muted">{t("searchResults", { n: entries.length, q: search })}</p>
      )}

      <table className="file-table">
        <tbody>
          {folders.map((folder) => (
            <tr
              key={`d:${folder.name}`}
              className="row folder"
              role="button"
              tabIndex={0}
              onClick={() => setCwd([...cwd, folder.name])}
              onKeyDown={(e) => {
                if (e.key === "Enter") setCwd([...cwd, folder.name]);
              }}
            >
              <td className="name">
                <span className="glyph">▸</span> {folder.name}/
              </td>
              <td className="size">{formatBytes(folder.bytes)}</td>
              <td className="account muted">{t("filesCount", { n: folder.count })}</td>
              <td className="actions" />
            </tr>
          ))}
          {entries.map((f) => (
            <tr key={`f:${f.path}`} className="row file">
              <td className="name" title={f.path}>
                <span className="glyph">▪</span>{" "}
                {query ? f.path : f.path.slice(prefix.length)}
                {f.version > 1 && <span className="badge">v{f.version}</span>}
              </td>
              <td className="size">{formatBytes(f.size)}</td>
              <td className="account">
                <span className="chip">{f.account}</span>
              </td>
              <td className="actions">
                <a className="icon" href={downloadUrl(f.path)} download title={t("download")}>
                  ↓
                </a>
                <button className="icon" title={t("deleteFile")} onClick={() => onDelete(f)}>
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {nothing && (
        <p className="muted empty">{query ? t("nothingMatches") : t("emptyFolder")}</p>
      )}
    </section>
  );
}
