// language: TypeScript, file: web/src/components/Sidebar.tsx
import { useState } from "react";
import { type Account, formatBytes } from "../api.ts";
import { useT } from "../i18n.ts";
import { Icon, type IconName } from "./Icon.tsx";

export type View = "drive" | "recent" | "trash" | "storage" | "settings" | "report";

interface Props {
  view: View;
  setView: (view: View) => void;
  accounts: Account[];
  trashCount?: number;
  onNewFolder: () => void;
  onUploadFile: () => void;
  onUploadFolder: () => void;
}

function NavItem({
  icon,
  label,
  active,
  badge,
  onClick,
}: {
  icon: IconName;
  label: string;
  active: boolean;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button className={`nav-item ${active ? "active" : ""}`} onClick={onClick}>
      <span className="nav-icon">
        <Icon name={icon} size={17} />
      </span>
      <span className="nav-label">{label}</span>
      {badge !== undefined && badge > 0 && <span className="nav-count">{badge}</span>}
    </button>
  );
}

export function Sidebar({
  view,
  setView,
  accounts,
  trashCount,
  onNewFolder,
  onUploadFile,
  onUploadFolder,
}: Props) {
  const t = useT();
  const [menuOpen, setMenuOpen] = useState(false);
  const totalLimit = accounts.reduce((s, a) => s + a.quota.limit, 0);
  const totalUsed = accounts.reduce((s, a) => s + a.quota.used, 0);
  const pct = totalLimit > 0 ? Math.min(100, (totalUsed / totalLimit) * 100) : 0;
  const close = () => setMenuOpen(false);

  return (
    <aside className="sidebar">
      <div className="new-wrap">
        <button className="new-btn" onClick={() => setMenuOpen((o) => !o)}>
          <Icon name="plus" size={18} />
          {t("newBtn")}
          <span className="caret">▾</span>
        </button>
        {menuOpen && (
          <>
            <div className="menu-backdrop" onClick={close} />
            <div className="menu" role="menu">
              <button
                className="menu-item"
                onClick={() => {
                  close();
                  onNewFolder();
                }}
              >
                <Icon name="folder" /> {t("newFolder")}
              </button>
              <button
                className="menu-item"
                onClick={() => {
                  close();
                  onUploadFile();
                }}
              >
                <Icon name="upload" /> {t("uploadFile")}
              </button>
              <button
                className="menu-item"
                onClick={() => {
                  close();
                  onUploadFolder();
                }}
              >
                <Icon name="folder" /> {t("uploadFolder")}
              </button>
            </div>
          </>
        )}
      </div>

      <nav className="nav">
        <NavItem
          icon="drive"
          label={t("myDrive")}
          active={view === "drive"}
          onClick={() => setView("drive")}
        />
        <NavItem
          icon="clock"
          label={t("recent")}
          active={view === "recent"}
          onClick={() => setView("recent")}
        />
        <NavItem
          icon="database"
          label={t("storageNav")}
          active={view === "storage"}
          onClick={() => setView("storage")}
        />
        <NavItem
          icon="trash"
          label={t("trashNav")}
          active={view === "trash"}
          badge={trashCount}
          onClick={() => setView("trash")}
        />
        <div className="nav-sep" />
        <NavItem
          icon="sliders"
          label={t("navSettings")}
          active={view === "settings"}
          onClick={() => setView("settings")}
        />
        <NavItem
          icon="bug"
          label={t("navBug")}
          active={view === "report"}
          onClick={() => setView("report")}
        />
      </nav>

      <div className="mini-storage">
        <div className="bar">
          <div className="fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="mini-caption">
          {formatBytes(totalUsed)} de {formatBytes(totalLimit)} usados
        </div>
        <div className="mini-caption muted">
          {accounts.length} conta(s) conectada(s)
        </div>
      </div>
    </aside>
  );
}
