// language: TypeScript, file: web/src/components/TrashView.tsx
// *Trash entries mirror the index rows with deleted_at set. Restore un-trashes in Drive
//  and clears deleted_at; purge deletes the Drive file for good and drops the row.*
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  type Account,
  type TrashEntry,
  ApiError,
  emptyTrash,
  formatBytes,
  listTrash,
  purgeTrash,
  restoreTrash,
} from "../api.ts";
import { fileType } from "../filetypes.ts";
import { LANG_LOCALE, useLang, useT } from "../i18n.ts";
import { Icon } from "./Icon.tsx";

interface Props {
  accounts: Account[];
  onChanged: () => void;
}

export function TrashView({ accounts, onChanged }: Props) {
  const t = useT();
  const lang = useLang();
  const [filter, setFilter] = useState("all");
  const [rows, setRows] = useState<TrashEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const dateFmt = useMemo(
    () =>
      new Intl.DateTimeFormat(LANG_LOCALE[lang], {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
    [lang],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await listTrash(filter));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void reload();
  }, [reload, tick]);

  const totalBytes = rows.reduce((s, r) => s + r.size, 0);

  const sourceLabel = (source: string | null): string => {
    if (source === "pool") return t("trashSourcePool");
    if (source === "drive") return t("trashSourceDrive");
    if (source === "version") return t("trashSourceVersion");
    return source ?? "?";
  };

  const restore = async (entry: TrashEntry) => {
    setBusy(`r:${entry.id}`);
    setError(null);
    setNotice(null);
    try {
      let res;
      try {
        res = await restoreTrash({ id: entry.id });
      } catch (err) {
        if (err instanceof ApiError && err.status === 502) {
          if (!window.confirm(`${err.message}\n\n${t("restoreIndexOnly")}`)) return;
          res = await restoreTrash({ id: entry.id, force: true });
        } else {
          throw err;
        }
      }
      setNotice(
        res.renamed
          ? t("restoreRenamed", { path: res.restored })
          : t("restoreDone", { path: res.restored }),
      );
      setTick((n) => n + 1);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const purge = async (entry: TrashEntry) => {
    if (!window.confirm(t("purgeConfirm", { path: entry.path }))) return;
    setBusy(`p:${entry.id}`);
    setError(null);
    setNotice(null);
    try {
      try {
        await purgeTrash({ id: entry.id });
      } catch (err) {
        if (err instanceof ApiError && err.status === 502) {
          if (!window.confirm(`${err.message}\n\n${t("removeIndexOnly")}`)) return;
          await purgeTrash({ id: entry.id, force: true });
        } else {
          throw err;
        }
      }
      setTick((n) => n + 1);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const emptyAll = async () => {
    if (rows.length === 0) return;
    if (
      !window.confirm(
        t("emptyTrashConfirm", { n: rows.length, size: formatBytes(totalBytes) }),
      )
    ) {
      return;
    }
    setBusy("empty");
    setError(null);
    setNotice(null);
    try {
      const res = await emptyTrash(filter);
      setNotice(t("emptyTrashDone", { n: res.purged, failed: res.failed }));
      if (res.failures.length > 0) {
        setError(res.failures.map((f) => `${f.path}: ${f.error}`).join("\n"));
      }
      setTick((n) => n + 1);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="view">
      <div className="toolbar">
        <h1>{t("trashNav")}</h1>
        <div className="toolbar-actions">
          <select
            className="select"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            title={t("filterAccount")}
          >
            <option value="all">{t("allAccounts")}</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.email}>
                {a.email}
              </option>
            ))}
          </select>
          <button className="btn ghost" onClick={() => setTick((n) => n + 1)}>
            <Icon name="clock" /> {t("refresh")}
          </button>
          <button
            className="btn danger"
            disabled={busy !== null || rows.length === 0}
            onClick={() => void emptyAll()}
          >
            <Icon name="flame" /> {busy === "empty" ? t("loading") : t("emptyTrash")}
          </button>
        </div>
      </div>

      {error && <div className="banner error">{error}</div>}
      {notice && <div className="banner ok">{notice}</div>}

      <p className="muted small">
        {t("trashSummary", { n: rows.length, size: formatBytes(totalBytes) })} · {t("trashEmptyHint")}
      </p>

      {loading && rows.length === 0 ? (
        <div className="empty-state">
          <Icon name="trash" size={36} />
          <p>{t("loading")}</p>
        </div>
      ) : rows.length === 0 ? (
        <div className="empty-state">
          <Icon name="trash" size={36} />
          <p>{t("trashEmpty")}</p>
        </div>
      ) : (
        <table className="file-table trash-table">
          <thead>
            <tr>
              <th className="th-name">{t("nameCol")}</th>
              <th>{t("ownerCol")}</th>
              <th>{t("sourceCol")}</th>
              <th className="th-date">{t("deletedCol")}</th>
              <th className="th-size">{t("sizeCol")}</th>
              <th className="th-actions">{t("actionsCol")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((entry) => (
              <tr key={entry.id} className="file-row">
                <td className="cell-name" title={entry.path}>
                  <span className={`file-icon ${fileType(entry.path, entry.mime).className}`}>
                    <Icon name={fileType(entry.path, entry.mime).icon} />
                  </span>{" "}
                  {entry.path}
                  {entry.version > 1 && <span className="badge">v{entry.version}</span>}
                </td>
                <td>
                  <span className="chip">{entry.account}</span>
                </td>
                <td>
                  <span className={`chip src-${entry.source ?? "unknown"}`}>{sourceLabel(entry.source)}</span>
                </td>
                <td className="muted">{dateFmt.format(entry.deletedAt)}</td>
                <td className="muted">{formatBytes(entry.size)}</td>
                <td className="cell-actions">
                  <button
                    className="btn tiny ghost"
                    disabled={busy !== null}
                    onClick={() => void restore(entry)}
                    title={t("restore")}
                  >
                    <Icon name="restore" /> {t("restore")}
                  </button>
                  <button
                    className="icon-btn danger"
                    disabled={busy !== null}
                    onClick={() => void purge(entry)}
                    title={t("purge")}
                  >
                    <Icon name="flame" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
