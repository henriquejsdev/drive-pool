// language: TypeScript, file: web/src/App.tsx
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type Account,
  type FileEntry,
  ApiError,
  connectAccount,
  deleteFile,
  disconnectAccount,
  listAccounts,
  listFiles,
  syncNow,
} from "./api.ts";
import { BugReportView } from "./components/BugReportView.tsx";
import { DriveView } from "./components/DriveView.tsx";
import { Icon } from "./components/Icon.tsx";
import { SettingsView } from "./components/SettingsView.tsx";
import { Sidebar, type View } from "./components/Sidebar.tsx";
import { StorageView } from "./components/StorageView.tsx";
import { type QueueItem, UploadQueue } from "./components/UploadQueue.tsx";
import { LangContext, useT } from "./i18n.ts";
import { type Prefs, applyPrefs, loadPrefs, savePrefs } from "./prefs.ts";

function joinPath(dir: string[], name: string): string {
  const clean = name.replaceAll("\\", "/").replace(/^\/+/, "");
  return `/${[...dir, ...clean.split("/").filter(Boolean)].join("/")}`;
}

export default function App() {
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs());
  const t = useT();
  const [view, setView] = useState<View>("drive");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [cwd, setCwd] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    applyPrefs(prefs);
    savePrefs(prefs);
  }, [prefs]);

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

  useEffect(() => {
    void refreshAccounts();
    void refreshFiles();
    const timer = setInterval(() => void refreshAccounts(), 60_000);
    return () => clearInterval(timer);
  }, [refreshAccounts, refreshFiles]);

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
      xhr.onerror = () => update({ status: "error", error: "sem conexão com o daemon" });
      xhr.send(file);
    },
    [cwd, refreshAccounts, refreshFiles],
  );

  const connect = async () => {
    try {
      const { url } = await connectAccount();
      window.open(url, "_blank", "noopener");
    } catch (err) {
      setError(String(err));
    }
  };

  const disconnect = async (account: Account) => {
    try {
      await disconnectAccount(account.id);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        if (!window.confirm(`${err.message}\n\nRemover a conta mesmo assim?`)) return;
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
    void refreshAccounts();
    void refreshFiles();
  };

  const remove = async (file: FileEntry) => {
    if (!window.confirm(`apagar do pool: ${file.path}?`)) return;
    try {
      await deleteFile(file.path);
    } catch (err) {
      if (err instanceof ApiError && err.status === 502) {
        if (!window.confirm(`${err.message}\n\nRemover só do índice?`)) return;
        try {
          await deleteFile(file.path, true);
        } catch (again) {
          setError(String(again));
          return;
        }
      } else {
        setError(String(err));
        return;
      }
    }
    void refreshFiles();
    void refreshAccounts();
  };

  const newFolder = () => {
    const name = window.prompt(t("folderNamePrompt"));
    if (!name) return;
    const clean = name.trim().replaceAll("/", "-");
    if (!clean) return;
    setCwd([...cwd, clean]);
    setView("drive");
  };

  const driveProps = {
    files,
    cwd,
    setCwd,
    search,
    accounts,
    onDelete: remove,
    onDropFiles: upload,
    onNewFolder: newFolder,
    onUploadFile: () => fileInputRef.current?.click(),
  } as const;

  return (
    <LangContext.Provider value={prefs.lang}>
      <div className="app">
        <header className="topbar">
          <div className="brand">
            <span className="dot" /> drive-pool
          </div>
          <div className="topsearch">
            <Icon name="search" />
            <input
              placeholder={t("searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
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
            onNewFolder={newFolder}
            onUploadFile={() => fileInputRef.current?.click()}
            onUploadFolder={() => folderInputRef.current?.click()}
          />

          <main className="content">
            {view === "drive" && <DriveView {...driveProps} mode="browse" />}
            {view === "recent" && <DriveView {...driveProps} mode="recent" />}
            {view === "storage" && (
              <StorageView
                accounts={accounts}
                onDisconnect={disconnect}
                onRefresh={() => void refreshAccounts(true)}
                onConnect={connect}
                onSync={async () => {
                  const reports = await syncNow(false);
                  void refreshFiles();
                  void refreshAccounts();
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
      </div>
    </LangContext.Provider>
  );
}
