// language: TypeScript, file: web/src/App.tsx
import { useCallback, useEffect, useState } from "react";
import {
  type Account,
  type FileEntry,
  ApiError,
  connectAccount,
  deleteFile,
  disconnectAccount,
  listAccounts,
  listFiles,
} from "./api.ts";
import { AccountsPanel } from "./components/AccountsPanel.tsx";
import { BugReportView } from "./components/BugReportView.tsx";
import { FileBrowser } from "./components/FileBrowser.tsx";
import { SettingsView } from "./components/SettingsView.tsx";
import { type QueueItem, UploadQueue } from "./components/UploadQueue.tsx";
import { LangContext, useT } from "./i18n.ts";
import { type Prefs, applyPrefs, loadPrefs, savePrefs } from "./prefs.ts";

type Tab = "files" | "settings" | "report";

function joinPath(dir: string[], name: string): string {
  return "/" + [...dir, name].join("/");
}

export default function App() {
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs());
  const t = useT();
  const [tab, setTab] = useState<Tab>("files");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [cwd, setCwd] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);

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
      const target = joinPath(cwd, file.name);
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

  return (
    <LangContext.Provider value={prefs.lang}>
      <div className="app">
        <header className="topbar">
          <div className="brand">
            <span className="dot" /> drive-pool
          </div>
          <nav className="tabs">
            <TabButton id="files" tab={tab} setTab={setTab} />
            <TabButton id="settings" tab={tab} setTab={setTab} />
            <TabButton id="report" tab={tab} setTab={setTab} />
          </nav>
          {tab === "files" && (
            <input
              className="search"
              placeholder={t("searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
          <button className="btn" onClick={connect}>
            {t("connectAccount")}
          </button>
        </header>

        {error && (
          <div className="banner error">
            <span>{error}</span>
            <button className="icon" onClick={() => setError(null)}>
              ×
            </button>
          </div>
        )}

        <div className="layout">
          <AccountsPanel
            accounts={accounts}
            onDisconnect={disconnect}
            onRefresh={() => void refreshAccounts(true)}
          />
          <main className="main">
            {tab === "files" && (
              <>
                <FileBrowser
                  files={files}
                  cwd={cwd}
                  setCwd={setCwd}
                  search={search}
                  onDelete={remove}
                  onDropFiles={upload}
                />
                <UploadQueue
                  items={queue}
                  onClear={() => setQueue((q) => q.filter((it) => it.status === "uploading"))}
                />
              </>
            )}
            {tab === "settings" && <SettingsView prefs={prefs} setPrefs={setPrefs} />}
            {tab === "report" && <BugReportView prefs={prefs} />}
          </main>
        </div>
      </div>
    </LangContext.Provider>
  );
}

function TabButton({ id, tab, setTab }: { id: Tab; tab: Tab; setTab: (t: Tab) => void }) {
  const t = useT();
  const label = id === "files" ? t("files") : id === "settings" ? t("settings") : t("bugTab");
  return (
    <button className={`tab ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>
      {label}
    </button>
  );
}
