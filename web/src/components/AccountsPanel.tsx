// language: TypeScript, file: web/src/components/AccountsPanel.tsx
import { formatBytes, type Account } from "../api.ts";
import { useT } from "../i18n.ts";

interface Props {
  accounts: Account[];
  onDisconnect: (account: Account) => void;
  onRefresh: () => void;
}

function pct(used: number, limit: number): number {
  return limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
}

export function AccountsPanel({ accounts, onDisconnect, onRefresh }: Props) {
  const t = useT();
  const totalLimit = accounts.reduce((s, a) => s + a.quota.limit, 0);
  const totalUsed = accounts.reduce((s, a) => s + a.quota.used, 0);

  return (
    <aside className="accounts">
      <div className="panel-head">
        <h2>{t("accounts")}</h2>
        <button className="icon" title={t("refreshQuotas")} onClick={onRefresh}>
          ⟳
        </button>
      </div>

      {accounts.length === 0 && <p className="muted">{t("noAccounts")}</p>}

      <ul className="account-list">
        {accounts.map((a) => (
          <li key={a.id} className={`account ${a.status}`}>
            <div className="account-line">
              <span className="account-email" title={a.email}>
                {a.email}
              </span>
              <button className="icon" title={t("disconnectAccount")} onClick={() => onDisconnect(a)}>
                ×
              </button>
            </div>
            <div className="bar">
              <div className="fill" style={{ width: `${pct(a.quota.used, a.quota.limit)}%` }} />
            </div>
            <div className="account-meta">
              <span>
                {formatBytes(a.quota.used)} / {formatBytes(a.quota.limit)}
              </span>
              <span className={a.status === "active" ? "ok" : "warn"}>{a.status}</span>
            </div>
          </li>
        ))}
      </ul>

      {accounts.length > 0 && (
        <div className="totals">
          <div className="totals-line">
            <span>{t("total")}</span>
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
        </div>
      )}
    </aside>
  );
}
