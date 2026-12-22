// language: TypeScript, file: web/src/App.tsx
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type Account,
  type DaemonStatus,
  type FileEntry,
  ApiError,
  connectAccount,
  createFolder,
  deleteFile,
  deleteFolder,
  disconnectAccount,
  getStatus,
  listAccounts,
  listFiles,
  listFolders,
  moveFile,
  renameFolder,
  syncNow,
} from "./api.ts";
import { BugReportView } from "./components/BugReportView.tsx";
import { DriveView } from "./components/DriveView.tsx";
import { Icon } from "./components/Icon.tsx";
import { SettingsView } from "./components/SettingsView.tsx";
import { Sidebar, type View } from "./components/Sidebar.tsx";
import { StorageView } from "./components/StorageView.tsx";
import { TrashView } from "./components/TrashView.tsx";
import { type QueueItem, UploadQueue } from "./components/UploadQueue.tsx";
import { LangContext, type StringKey, translate } from "./i18n.ts";
import { type Prefs, applyPrefs, loadPrefs, savePrefs } from "./prefs.ts";

function joinPath(dir: string[], name: string): string {
  const clean = name.replaceAll("\\", "/").replace(/^\/+/, "");
  return `/${[...dir, ...clean.split("/").filter(Boolean)].join("/")}`;
}

function parentOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i <= 0 ? "/" : path.slice(0, i);
}

export default function App() {
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs());
  // App renders the LangContext.Provider itself, so useT() here would read the default
  // ("pt") from above the provider and leave the topbar forever in Portuguese
  const t = useCallback(
    (key: StringKey, vars?: Record<string, string | number>) =>
      translate(prefs.lang, key, vars),
    [prefs.lang],
  );
  const [view, setView] = useState<View>("drive");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [status, setStatus] = useState<DaemonStatus | null>(null);
  // splash until the first batch (accounts, files, folders, status) comes back
  const [booting, setBooting] = useState(true);
  const [bootProgress, setBootProgress] = useState(0);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [cwd, setCwd] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [connectUrl, setConnectUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    applyPrefs(prefs);
    savePrefs(prefs);
  }, [prefs]);

  // `/` or Ctrl+K jumps to the search box; Escape inside it clears the query
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const refreshAccounts = useCallback(async (fresh = false) => {
    try {
      setAccounts(await listAccounts(fresh));
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const refreshFiles = useCallback(async () => {
    try {
      setFiles(await listFiles("/"));
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const refreshFolders = useCallback(async () => {
    try {
      const res = await listFolders();
      setFolders(res.folders.map((f) => f.path));
    } catch (err) {
      setError(String(err));
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await getStatus());
    } catch {
      // status is only used for the trash badge; keep the last value on a hiccup
    }
  }, []);

  const refreshAll = useCallback(() => {
    void refreshAccounts();
    void refreshFiles();
    void refreshFolders();
    void refreshStatus();
  }, [refreshAccounts, refreshFiles, refreshFolders, refreshStatus]);

  useEffect(() => {
    let alive = true;
    let done = 0;
    // four requests: the bar tracks how many settled, the splash leaves when all did
    const step = () => {
      done += 1;
      if (alive) setBootProgress(done / 4);
    };
    const tasks = [refreshAccounts(), refreshFiles(), refreshFolders(), refreshStatus()].map(
      (p) => p.finally(step),
    );
    void Promise.allSettled(tasks).then(() => {
      if (alive) setBooting(false);
    });
    // never trap the operator on the splash if a request hangs
    const safety = setTimeout(() => {
      if (alive) setBooting(false);
    }, 8_000);
    const timer = setInterval(() => void refreshAccounts(), 60_000);
    return () => {
      alive = false;
      clearTimeout(safety);
      clearInterval(timer);
    };
  }, [refreshAccounts, refreshFiles, refreshFolders, refreshStatus]);

  const upload = useCallback(
    (file: File) => {
      const id = crypto.randomUUID();
      const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
      const target = joinPath(cwd, relative && relative.length > 0 ? relative : file.name);
      setQueue((q) => [
        ...q,
        { id, name: file.name, target, size: file.size, progress: 0, status: "uploading" },
      ]);
      const update = (patch: Partial<QueueItem>) =>
        setQueue((q) => q.map((it) => (it.id === id ? { ...it, ...patch } : it)));

      const xhr = new XMLHttpRequest();
      xhr.open("PUT", `/files?path=${encodeURIComponent(target)}`);
      xhr.setRequestHeader("content-type", "application/octet-stream");
      xhr.setRequestHeader("x-file-mime", file.type || "application/octet-stream");
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) update({ progress: e.loaded / e.total });
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          const body = JSON.parse(xhr.responseText) as { account: string };
          update({ status: "done", progress: 1, account: body.account });
          void refreshFiles();
          void refreshAccounts();
          void refreshStatus();
        } else {
          let msg = `${xhr.status}`;
          try {
            msg =
              (JSON.parse(xhr.responseText) as { error?: { message?: string } }).error?.message ??
              msg;
          } catch {
            // keep the status code
          }
          update({ status: "error", error: msg });
        }
      };
      xhr.onerror = () => update({ status: "error", error: t("noDaemon") });
      xhr.send(file);
    },
    [cwd, refreshAccounts, refreshFiles, refreshStatus, t],
  );

  const connect = async () => {
    try {
      const { url } = await connectAccount();
      // the consent screen always warns about the unverified app; explain it before
      // sending the operator there instead of letting Google surprise them
      setConnectUrl(url);
    } catch (err) {
      setError(String(err));
    }
  };

  const openConsent = () => {
    if (connectUrl) window.open(connectUrl, "_blank", "noopener");
    setConnectUrl(null);
  };

  const disconnect = async (account: Account) => {
    try {
      await disconnectAccount(account.id);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        if (!window.confirm(`${err.message}\n\n${t("forceRemoveAccount")}`)) return;
        try {
          await disconnectAccount(account.id, true);
        } catch (again) {
          setError(String(again));
          return;
        }
      } else {
        setError(String(err));
        return;
      }
    }
    refreshAll();
  };

  const remove = async (path: string) => {
    if (!window.confirm(t("moveToTrashConfirm", { path }))) return;
    try {
      await deleteFile(path);
    } catch (err) {
      if (err instanceof ApiError && err.status === 502) {
        if (!window.confirm(`${err.message}\n\n${t("removeIndexOnly")}`)) return;
        try {
          await deleteFile(path, true);
        } catch (again) {
          setError(String(again));
          return;
        }
      } else {
        setError(String(err));
        return;
      }
    }
    refreshAll();
  };

  const rename = async (file: FileEntry) => {
    const input = window.prompt(t("renamePrompt"), file.path);
    if (!input) return;
    const trimmed = input.trim().replaceAll("\\", "/");
    if (!trimmed) return;
    const target = trimmed.includes("/")
      ? trimmed.startsWith("/")
        ? trimmed
        : `/${trimmed}`
      : `${parentOf(file.path) === "/" ? "" : parentOf(file.path)}/${trimmed}`;
    if (target === file.path) return;
    try {
      await moveFile(file.path, target);
      refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const renameFolderAction = async (folderPath: string) => {
    const input = window.prompt(t("folderRenamePrompt"), folderPath);
    if (!input) return;
    let target = input.trim().replaceAll("\\", "/");
    if (!target) return;
    if (!target.startsWith("/")) target = `/${target}`;
    target = target.replace(/\/+$/, "") || "/";
    if (target === folderPath) return;
    try {
      await renameFolder(folderPath, target);
      const cwdPath = "/" + cwd.join("/");
      if (cwdPath === folderPath || cwdPath.startsWith(`${folderPath}/`)) {
        const rest = cwdPath.slice(folderPath.length);
        const nextPath = `${target === "/" ? "" : target}${rest}`;
        setCwd(nextPath.split("/").filter(Boolean));
      }
      refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const deleteFolderAction = async (folderPath: string) => {
    if (!window.confirm(t("folderDeleteConfirm", { path: folderPath }))) return;
    try {
      await deleteFolder(folderPath);
      const cwdPath = "/" + cwd.join("/");
      if (cwdPath === folderPath || cwdPath.startsWith(`${folderPath}/`)) {
        const parent = parentOf(folderPath);
        setCwd(parent === "/" ? [] : parent.split("/").filter(Boolean));
      }
      refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const newFolder = async () => {
    const name = window.prompt(t("folderNamePrompt"));
    if (!name) return;
    const clean = name.trim().replaceAll("/", "-").replaceAll("\\", "-");
    if (!clean) return;
    const path = joinPath(cwd, clean);
    try {
      await createFolder(path);
      setCwd([...cwd, clean]);
      setView("drive");
      refreshFolders();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const driveProps = {
    files,
    folders,
    cwd,
    setCwd,
    search,
    accounts,
    onDelete: (file: FileEntry) => void remove(file.path),
    onRename: (file: FileEntry) => void rename(file),
    onFolderRename: (p: string) => void renameFolderAction(p),
    onFolderDelete: (p: string) => void deleteFolderAction(p),
    onDropFiles: upload,
    onNewFolder: () => void newFolder(),
    onUploadFile: () => fileInputRef.current?.click(),
  } as const;

  return (
    <LangContext.Provider value={prefs.lang}>
      <div className="app">
        {booting && (
          <div className="boot" role="status" aria-live="polite" aria-label={t("bootHint")}>
            <span className="boot-mark">
              <Icon name="drive" size={30} />
            </span>
            <h1 className="boot-name">drive-pool</h1>
            <div className="boot-bar">
              <span style={{ width: `${Math.round(bootProgress * 100)}%` }} />
            </div>
            <p className="boot-hint">{t("bootHint")}</p>
          </div>
        )}
        <header className="topbar">
          <div className="brand">
            <span className="dot" /> drive-pool
          </div>
          <div className="topsearch" title={t("searchHint")}>
            <Icon name="search" />
            <input
              ref={searchInputRef}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchPlaceholder")}
              title={t("searchHint")}
              value={search}
              onChange={(e) => {
                const value = e.target.value;
                setSearch(value);
                if (value.trim() && view !== "drive" && view !== "recent") setView("drive");
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape" && search) {
                  e.preventDefault();
                  setSearch("");
                }
              }}
            />
            {search ? (
              <button
                className="icon-btn search-clear"
                title={t("searchClear")}
                onClick={() => {
                  setSearch("");
                  searchInputRef.current?.focus();
                }}
              >
                <Icon name="x" size={14} />
              </button>
            ) : (
              <kbd className="search-kbd" title={t("searchShortcut")}>
                /
              </kbd>
            )}
          </div>
          <div className="topactions">
            <button className="btn" onClick={connect}>
              <Icon name="plus" /> {t("connectAccount")}
            </button>
          </div>
        </header>

        {error && (
          <div className="banner error">
            <span>{error}</span>
            <button className="icon-btn" onClick={() => setError(null)}>
              <Icon name="x" />
            </button>
          </div>
        )}

        <div className="shell">
          <Sidebar
            view={view}
            setView={setView}
            accounts={accounts}
            trashCount={status?.trashCount}
            onNewFolder={() => void newFolder()}
            onUploadFile={() => fileInputRef.current?.click()}
            onUploadFolder={() => folderInputRef.current?.click()}
          />

          <main className="content">
            {view === "drive" && <DriveView {...driveProps} mode="browse" />}
            {view === "recent" && <DriveView {...driveProps} mode="recent" />}
            {view === "trash" && <TrashView accounts={accounts} onChanged={refreshAll} />}
            {view === "storage" && (
              <StorageView
                accounts={accounts}
                onDisconnect={disconnect}
                onRefresh={() => void refreshAccounts(true)}
                onConnect={connect}
                onTrash={(path) => void remove(path)}
                onSync={async () => {
                  const reports = await syncNow(false);
                  refreshAll();
                  return reports;
                }}
              />
            )}
            {view === "settings" && <SettingsView prefs={prefs} setPrefs={setPrefs} />}
            {view === "report" && <BugReportView prefs={prefs} />}
            {(view === "drive" || view === "recent") && (
              <UploadQueue
                items={queue}
                onClear={() => setQueue((q) => q.filter((it) => it.status === "uploading"))}
              />
            )}
          </main>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            for (const f of Array.from(e.target.files ?? [])) upload(f);
            e.target.value = "";
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          hidden
          {...({ webkitdirectory: "" } as Record<string, string>)}
          onChange={(e) => {
            for (const f of Array.from(e.target.files ?? [])) upload(f);
            e.target.value = "";
          }}
        />

        {connectUrl && (
          <div
            className="preview-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={t("connectHelpTitle")}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setConnectUrl(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") setConnectUrl(null);
            }}
          >
            <div className="connect-modal">
              <header className="connect-head">
                <span className="connect-icon">
                  <Icon name="info" size={20} />
                </span>
                <h3>{t("connectHelpTitle")}</h3>
              </header>
              <ol className="connect-steps">
                <li>{t("connectStep1")}</li>
                <li>{t("connectStep2")}</li>
                <li>{t("connectStep3")}</li>
              </ol>
              <p className="connect-local">{t("connectLocalNote")}</p>
              <p className="muted small">{t("connectHelpWhyShort")}</p>
              <div className="row connect-actions">
                <button className="btn ghost" onClick={() => setConnectUrl(null)}>
                  {t("cancel")}
                </button>
                <button className="btn" onClick={openConsent} autoFocus>
                  {t("connectHelpContinue")} <Icon name="external" size={14} />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </LangContext.Provider>
  );
}
