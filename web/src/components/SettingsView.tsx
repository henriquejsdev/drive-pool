// language: TypeScript, file: web/src/components/SettingsView.tsx
import { useEffect, useState } from "react";
import {
  type Settings,
  type UpdateState,
  applyUpdate,
  checkUpdate,
  getSettings,
  getUpdate,
  saveSettings,
} from "../api.ts";
import { useT } from "../i18n.ts";
import { ACCENT_PRESETS, type Prefs, type Theme } from "../prefs.ts";

interface Props {
  prefs: Prefs;
  setPrefs: (prefs: Prefs) => void;
}

export function SettingsView({ prefs, setPrefs }: Props) {
  const t = useT();
  const [server, setServer] = useState<Settings | null>(null);
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getSettings()
      .then(setServer)
      .catch((err) => setError(String(err)));
    getUpdate()
      .then(setUpdate)
      .catch((err) => setError(String(err)));
  }, []);

  const saveServer = async (patch?: Partial<Settings>) => {
    if (!server) return;
    setBusy("save");
    setError(null);
    try {
      const next = await saveSettings({ ...server, ...patch });
      setServer(next);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(null);
    }
  };

  const runCheck = async () => {
    setBusy("check");
    setError(null);
    try {
      setUpdate(await checkUpdate());
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(null);
    }
  };

  const runApply = async () => {
    if (!window.confirm("aplicar a atualização e reiniciar o daemon agora?")) return;
    setBusy("apply");
    setError(null);
    try {
      await applyUpdate();
      setUpdateMsg(t("restarting"));
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(null);
    }
  };

  const policyHint =
    server?.placementPolicy === "round_robin"
      ? t("hintRoundRobin")
      : server?.placementPolicy === "affinity"
        ? t("hintAffinity")
        : t("hintMostFree");

  const updateLine = update?.error
    ? update.error
    : update?.available
      ? update.staged
        ? t("updateStaged", { v: update.latest ?? "" })
        : t("updateAvailable", { v: update.latest ?? "" })
      : update?.latest
        ? t("upToDate")
        : t("noRelease");

  return (
    <div className="view">
      <div className="toolbar">
        <h1>{t("navSettings")}</h1>
      </div>
      {error && <div className="banner error">{error}</div>}

      <section className="card">
        <h3>{t("appearance")}</h3>
        <div className="grid2">
          <label className="field">
            <span>{t("theme")}</span>
            <select
              value={prefs.theme}
              onChange={(e) => setPrefs({ ...prefs, theme: e.target.value as Theme })}
            >
              <option value="dark">{t("themeDark")}</option>
              <option value="light">{t("themeLight")}</option>
              <option value="custom">{t("themeCustom")}</option>
            </select>
          </label>
          <label className="field">
            <span>{t("language")}</span>
            <select
              value={prefs.lang}
              onChange={(e) => setPrefs({ ...prefs, lang: e.target.value as Prefs["lang"] })}
            >
              <option value="pt">Português (Brasil)</option>
              <option value="en">English</option>
            </select>
          </label>
          <label className="field">
            <span>{t("accentColor")}</span>
            <div className="color-row">
              <input
                type="color"
                value={prefs.accent}
                onChange={(e) => setPrefs({ ...prefs, accent: e.target.value })}
              />
              <code>{prefs.accent}</code>
            </div>
          </label>
          {prefs.theme === "custom" && (
            <label className="field">
              <span>{t("backgroundColor")}</span>
              <div className="color-row">
                <input
                  type="color"
                  value={prefs.background}
                  onChange={(e) => setPrefs({ ...prefs, background: e.target.value })}
                />
                <code>{prefs.background}</code>
              </div>
            </label>
          )}
        </div>
        <div className="field">
          <span>{t("presets")}</span>
          <div className="swatches">
            {ACCENT_PRESETS.map((color) => (
              <button
                key={color}
                className={`swatch ${prefs.accent === color ? "active" : ""}`}
                style={{ background: color }}
                title={color}
                onClick={() => setPrefs({ ...prefs, accent: color })}
              />
            ))}
          </div>
        </div>
      </section>

      {server && (
        <section className="card">
          <h3>{t("allocation")}</h3>
          <div className="grid2">
            <label className="field">
              <span>{t("placementPolicy")}</span>
              <select
                value={server.placementPolicy}
                onChange={(e) =>
                  setServer({ ...server, placementPolicy: e.target.value as Settings["placementPolicy"] })
                }
              >
                <option value="most_free">{t("policyMostFree")}</option>
                <option value="round_robin">{t("policyRoundRobin")}</option>
                <option value="affinity">{t("policyAffinity")}</option>
              </select>
              <small className="muted">{policyHint}</small>
            </label>
            <label className="field">
              <span>{t("reserveMb")}</span>
              <input
                type="number"
                min={0}
                max={102400}
                value={server.reserveMb}
                onChange={(e) => setServer({ ...server, reserveMb: Number(e.target.value) })}
              />
              <small className="muted">{t("reserveHint")}</small>
            </label>
          </div>
          <div className="row">
            <button className="btn" disabled={busy !== null} onClick={() => void saveServer()}>
              {busy === "save" ? t("saving") : saved ? t("saved") : t("save")}
            </button>
          </div>
        </section>
      )}

      <section className="card">
        <h3>{t("updates")}</h3>
        <div className="kv">
          <span>{t("version")}</span>
          <code>{update?.current ?? "…"}</code>
          {update?.repoUrl && (
            <a href={update.repoUrl} target="_blank" rel="noreferrer">
              {update.repo}
            </a>
          )}
        </div>
        {server && (
          <label className="check">
            <input
              type="checkbox"
              checked={server.autoUpdate}
              onChange={(e) => {
                setServer({ ...server, autoUpdate: e.target.checked });
                void saveServer({ autoUpdate: e.target.checked });
              }}
            />
            {t("autoUpdate")}
          </label>
        )}
        <small className="muted">{t("autoUpdateHint")}</small>
        <div className="row">
          <button className="btn ghost" disabled={busy !== null} onClick={() => void runCheck()}>
            {busy === "check" ? t("checking") : t("checkNow")}
          </button>
          {update?.available && (
            <button className="btn" disabled={busy !== null} onClick={() => void runApply()}>
              {busy === "apply" ? t("applying") : t("applyRestart")}
            </button>
          )}
        </div>
        <p className="muted">{updateMsg ?? updateLine}</p>
        {update?.notes && (
          <details>
            <summary>{t("releaseNotes")}</summary>
            <pre className="notes">{update.notes}</pre>
          </details>
        )}
      </section>
    </div>
  );
}
