// language: TypeScript, file: web/src/components/StorageView.tsx
import { useEffect, useMemo, useState } from "react";
import {
  type Account,
  type DuplicateGroup,
  type LargestEntry,
  type SyncReport,
  downloadUrl,
  formatBytes,
  listDuplicates,
  listLargest,
} from "../api.ts";
import { fileType } from "../filetypes.ts";
import { useT } from "../i18n.ts";
import { Icon } from "./Icon.tsx";

interface Props {
  accounts: Account[];
  onDisconnect: (account: Account) => void;
  onRefresh: () => void;
  onConnect: () => void;
  onSync: () => Promise<SyncReport[]>;
  onTrash: (path: string) => void;
}

function pct(used: number, limit: number): number {
  return limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
}

export function StorageView({ accounts, onDisconnect, onRefresh, onConnect, onSync, onTrash }: Props) {
  const t = useT();
  const totalLimit = accounts.reduce((s, a) => s + a.quota.limit, 0);
  const totalUsed = accounts.reduce((s, a) => s + a.quota.used, 0);
  const [reports, setReports] = useState<SyncReport[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [topAccount, setTopAccount] = useState("all");
  const [topLimit, setTopLimit] = useState(100);
  const [largest, setLargest] = useState<LargestEntry[]>([]);
  const [topLoading, setTopLoading] = useState(true);
  const [topTick, setTopTick] = useState(0);
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([]);
  const [dupLoading, setDupLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setDupLoading(true);
    listDuplicates(100)
      .then((rows) => {
        if (alive) {
          setDuplicates(rows);
          setDupLoading(false);
        }
      })
      .catch(() => {
        if (alive) setDupLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [topTick]);

  useEffect(() => {
    let alive = true;
    setTopLoading(true);
    listLargest(topAccount, topLimit)
      .then((rows) => {
        if (alive) {
          setLargest(rows);
          setTopLoading(false);
        }
      })
      .catch((err) => {
        if (alive) {
          setError(err instanceof Error ? err.message : String(err));
          setTopLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [topAccount, topLimit, topTick]);

  const maxSize = useMemo(() => largest.reduce((m, f) => Math.max(m, f.size), 0), [largest]);
  const topBytes = useMemo(() => largest.reduce((s, f) => s + f.size, 0), [largest]);

  const runSync = async () => {
    setBusy(true);
    setError(null);
    try {
      setReports(await onSync());
      setTopTick((n) => n + 1);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="view">
      <div className="toolbar">
        <h1>{t("storageNav")}</h1>
        <div className="toolbar-actions">
          <button className="btn ghost" onClick={onRefresh}>
            <Icon name="clock" /> {t("refresh")}
          </button>
          <button className="btn ghost" disabled={busy} onClick={() => void runSync()} title={t("syncHint")}>
            <Icon name="database" /> {busy ? t("syncing") : t("sync")}
          </button>
          <button className="btn" onClick={onConnect}>
            <Icon name="plus" /> {t("connectAccount")}
          </button>
        </div>
      </div>

      {error && <div className="banner error">{error}</div>}

      {reports && (
        <section className="card">
          <h3>{t("sync")}</h3>
          {reports.map((r) => (
            <div key={r.account} className="kv">
              <span>{r.account}</span>
              <span className="muted">
                {t("syncImported", { n: r.imported })} · {t("syncUpdated", { n: r.updated })} ·{" "}
                {t("syncRemoved", { n: r.removed })}
              </span>
            </div>
          ))}
        </section>
      )}

      <section className="card">
        <div className="storage-total">
          <span className="muted">{t("storageTotal")}</span>
          <strong>
            {formatBytes(totalUsed)} / {formatBytes(totalLimit)}
          </strong>
        </div>
        <div className="bar big">
          <div className="fill" style={{ width: `${pct(totalUsed, totalLimit)}%` }} />
        </div>
        <span className="muted">
          {t("freeInPool", { size: formatBytes(Math.max(0, totalLimit - totalUsed)) })}
        </span>
      </section>

      {accounts.length === 0 && (
        <section className="card">
          <p className="muted">{t("connectFirst")}</p>
          <div>
            <button className="btn" onClick={onConnect}>
              <Icon name="plus" /> {t("connectAccount")}
            </button>
          </div>
        </section>
      )}

      {accounts.map((a) => (
        <section key={a.id} className={`card account-card ${a.status}`}>
          <div className="account-head">
            <span className="account-email">{a.email}</span>
            <span className={`chip ${a.status === "active" ? "ok" : "warn"}`}>{a.status}</span>
            <button
              className="icon-btn"
              title={t("disconnectAccount")}
              onClick={() => onDisconnect(a)}
            >
              <Icon name="x" />
            </button>
          </div>
          <div className="bar">
            <div className="fill" style={{ width: `${pct(a.quota.used, a.quota.limit)}%` }} />
          </div>
          <div className="account-meta">
            <span>
              {formatBytes(a.quota.used)} / {formatBytes(a.quota.limit)}
            </span>
            <span>{t("filesOnAccount", { n: a.files.count, size: formatBytes(a.files.bytes) })}</span>
          </div>
        </section>
      ))}

      <section className="card">
        <div className="section-head">
          <div>
            <h3>{t("largestFiles")}</h3>
            <small className="muted">{t("largestHint")}</small>
          </div>
          <div className="toolbar-actions">
            <select
              className="select"
              value={topAccount}
              onChange={(e) => setTopAccount(e.target.value)}
              title={t("filterAccount")}
            >
              <option value="all">{t("allOption")}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.email}>
                  {a.email}
                </option>
              ))}
            </select>
            <select
              className="select"
              value={String(topLimit)}
              onChange={(e) => setTopLimit(Number(e.target.value))}
              title={t("largestFiles")}
            >
              {[25, 50, 100, 250, 500].map((n) => (
                <option key={n} value={n}>
                  top {n}
                </option>
              ))}
            </select>
            <button className="btn ghost" onClick={() => setTopTick((n) => n + 1)}>
              <Icon name="clock" /> {t("refresh")}
            </button>
          </div>
        </div>

        {topLoading && largest.length === 0 ? (
          <p className="muted">{t("loading")}</p>
        ) : largest.length === 0 ? (
          <p className="muted">{t("noFilesIndexed")}</p>
        ) : (
          <>
            <p className="muted small">
              {t("filesCount", { n: largest.length })} · {formatBytes(topBytes)}
            </p>
            <table className="file-table largest-table">
              <thead>
                <tr>
                  <th className="th-rank">{t("rankCol")}</th>
                  <th className="th-name">{t("nameCol")}</th>
                  <th>{t("ownerCol")}</th>
                  <th className="th-share">{t("shareOfLargest")}</th>
                  <th className="th-size">{t("sizeCol")}</th>
                  <th className="th-actions">{t("actionsCol")}</th>
                </tr>
              </thead>
              <tbody>
                {largest.map((f, i) => (
                  <tr key={`${f.id}:${f.path}`} className="file-row">
                    <td className="muted rank-cell">{i + 1}</td>
                    <td className="cell-name" title={f.path}>
                      <span className={`file-icon ${fileType(f.path, f.mime).className}`}>
                        <Icon name={fileType(f.path, f.mime).icon} />
                      </span>{" "}
                      {f.path}
                      {f.version > 1 && <span className="badge">v{f.version}</span>}
                    </td>
                    <td>
                      <span className="chip">{f.account}</span>
                    </td>
                    <td>
                      <div className="share-bar" title={maxSize > 0 ? `${((f.size / maxSize) * 100).toFixed(1)}%` : ""}>
                        <div
                          className="fill"
                          style={{ width: `${maxSize > 0 ? Math.max(2, (f.size / maxSize) * 100) : 0}%` }}
                        />
                      </div>
                    </td>
                    <td className="muted">{formatBytes(f.size)}</td>
                    <td className="cell-actions">
                      <a className="icon-btn" href={downloadUrl(f.path)} download title={t("download")}>
                        <Icon name="download" />
                      </a>
                      <button
                        className="icon-btn danger"
                        title={t("deleteFile")}
                        onClick={() => onTrash(f.path)}
                      >
                        <Icon name="trash" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h3>{t("duplicatesTitle")}</h3>
            <small className="muted">{t("duplicatesHint")}</small>
          </div>
        </div>
        {dupLoading && duplicates.length === 0 ? (
          <p className="muted">{t("loading")}</p>
        ) : duplicates.length === 0 ? (
          <p className="muted">{t("duplicatesNone")}</p>
        ) : (
          <>
            <p className="muted small">
              {t("duplicatesWasted", {
                groups: duplicates.length,
                copies: duplicates.reduce((s, g) => s + g.count - 1, 0),
                size: formatBytes(duplicates.reduce((s, g) => s + g.wasted, 0)),
              })}
            </p>
            {duplicates.map((g) => (
              <div key={g.sha256} className="dup-group">
                <div className="muted small">
                  {t("duplicatesCount", { n: g.count, size: formatBytes(g.size) })} ·{" "}
                  <span className="chip">{g.sha256.slice(0, 12)}</span>
                </div>
                {g.files.map((f) => (
                  <div key={f.path} className="kv dup-row">
                    <span className="cell-name" title={f.path}>
                      {f.path}
                    </span>
                    <span className="chip">{f.account}</span>
                    <button
                      className="icon-btn danger"
                      title={t("deleteFile")}
                      onClick={() => onTrash(f.path)}
                    >
                      <Icon name="trash" />
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </>
        )}
      </section>
    </div>
  );
}
