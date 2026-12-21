// language: TypeScript, file: web/src/components/StorageView.tsx
import { useState } from "react";
import { type Account, type SyncReport, formatBytes } from "../api.ts";
import { useT } from "../i18n.ts";
import { Icon } from "./Icon.tsx";

interface Props {
  accounts: Account[];
  onDisconnect: (account: Account) => void;
  onRefresh: () => void;
  onConnect: () => void;
  onSync: () => Promise<SyncReport[]>;
}

function pct(used: number, limit: number): number {
  return limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
}

export function StorageView({ accounts, onDisconnect, onRefresh, onConnect, onSync }: Props) {
  const t = useT();
  const totalLimit = accounts.reduce((s, a) => s + a.quota.limit, 0);
  const totalUsed = accounts.reduce((s, a) => s + a.quota.used, 0);
  const [reports, setReports] = useState<SyncReport[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runSync = async () => {
    setBusy(true);
    setError(null);
    try {
      setReports(await onSync());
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
    </div>
  );
}
