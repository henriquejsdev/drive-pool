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
import { LANG_FLAGS, LANG_NAMES, LANGS, useT } from "../i18n.ts";
import {
  ACCENT_PRESETS,
  DEFAULT_PREFS,
  PALETTES,
  type Density,
  type FontChoice,
  type Prefs,
  type Theme,
} from "../prefs.ts";
import { Icon } from "./Icon.tsx";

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
    if (!window.confirm(t("applyConfirm"))) return;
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

  const set = <K extends keyof Prefs>(key: K, value: Prefs[K]) =>
    setPrefs({ ...prefs, [key]: value });

  const applyPalette = (id: string) => {
    const p = PALETTES.find((x) => x.id === id);
    if (!p) return;
    setPrefs({
      ...prefs,
      theme: p.theme,
      accent: p.accent,
      background: p.background,
      panel: p.panel,
      text: p.text,
    });
  };

  const activePalette = PALETTES.find(
    (p) =>
      p.theme === prefs.theme &&
      p.accent.toLowerCase() === prefs.accent.toLowerCase() &&
      p.background.toLowerCase() === prefs.background.toLowerCase() &&
      p.panel.toLowerCase() === prefs.panel.toLowerCase() &&
      p.text.toLowerCase() === prefs.text.toLowerCase(),
  );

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
            <select value={prefs.theme} onChange={(e) => set("theme", e.target.value as Theme)}>
              <option value="dark">{t("themeDark")}</option>
              <option value="light">{t("themeLight")}</option>
              <option value="custom">{t("themeCustom")}</option>
            </select>
          </label>
          <label className="field">
            <span>
              {LANG_FLAGS[prefs.lang]} {t("language")}
            </span>
            <select value={prefs.lang} onChange={(e) => set("lang", e.target.value as Prefs["lang"])}>
              {LANGS.map((l) => (
                <option key={l} value={l}>
                  {LANG_FLAGS[l]} {LANG_NAMES[l]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="field">
          <span>{t("palettes")}</span>
          <div className="palette-grid">
            {PALETTES.map((p) => (
              <button
                key={p.id}
                className={`palette-card ${activePalette?.id === p.id ? "active" : ""}`}
                onClick={() => applyPalette(p.id)}
                title={p.name}
              >
                <span className="palette-preview" style={{ background: p.background }}>
                  <span className="palette-panel" style={{ background: p.panel }}>
                    <span className="palette-dot" style={{ background: p.accent }} />
                    <span className="palette-line" style={{ background: p.text }} />
                  </span>
                </span>
                <span className="palette-name">{p.name}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid2">
          <label className="field">
            <span>{t("accentColor")}</span>
            <div className="color-row">
              <input type="color" value={prefs.accent} onChange={(e) => set("accent", e.target.value)} />
              <code>{prefs.accent}</code>
            </div>
          </label>
          {prefs.theme === "custom" && (
            <>
              <label className="field">
                <span>{t("backgroundColor")}</span>
                <div className="color-row">
                  <input
                    type="color"
                    value={prefs.background}
                    onChange={(e) => set("background", e.target.value)}
                  />
                  <code>{prefs.background}</code>
                </div>
              </label>
              <label className="field">
                <span>{t("panelColor")}</span>
                <div className="color-row">
                  <input type="color" value={prefs.panel} onChange={(e) => set("panel", e.target.value)} />
                  <code>{prefs.panel}</code>
                </div>
              </label>
              <label className="field">
                <span>{t("textColor")}</span>
                <div className="color-row">
                  <input type="color" value={prefs.text} onChange={(e) => set("text", e.target.value)} />
                  <code>{prefs.text}</code>
                </div>
              </label>
            </>
          )}
        </div>

        <div className="field">
          <span>{t("presets")}</span>
          <div className="swatches">
            {ACCENT_PRESETS.map((color) => (
              <button
                key={color}
                className={`swatch ${prefs.accent.toLowerCase() === color.toLowerCase() ? "active" : ""}`}
                style={{ background: color }}
                title={color}
                onClick={() => set("accent", color)}
              />
            ))}
          </div>
        </div>
        <small className="muted">{t("appearanceHint")}</small>
      </section>

      <section className="card">
        <h3>{t("layout")}</h3>
        <div className="grid2">
          <label className="field">
            <span>{t("density")}</span>
            <select value={prefs.density} onChange={(e) => set("density", e.target.value as Density)}>
              <option value="compact">{t("densityCompact")}</option>
              <option value="cozy">{t("densityCozy")}</option>
              <option value="comfortable">{t("densityComfortable")}</option>
            </select>
          </label>
          <label className="field">
            <span>{t("fontFamily")}</span>
            <select value={prefs.font} onChange={(e) => set("font", e.target.value as FontChoice)}>
              <option value="system">{t("fontSystem")}</option>
              <option value="mono">{t("fontMono")}</option>
              <option value="serif">{t("fontSerif")}</option>
            </select>
          </label>
          <label className="field">
            <span>
              {t("fontSize")} <code className="value-badge">{t("px", { n: prefs.fontSize })}</code>
            </span>
            <input
              type="range"
              min={12}
              max={17}
              step={1}
              value={prefs.fontSize}
              onChange={(e) => set("fontSize", Number(e.target.value))}
            />
          </label>
          <label className="field">
            <span>
              {t("cornerRadius")} <code className="value-badge">{t("px", { n: prefs.radius })}</code>
            </span>
            <input
              type="range"
              min={0}
              max={20}
              step={1}
              value={prefs.radius}
              onChange={(e) => set("radius", Number(e.target.value))}
            />
          </label>
          <label className="field">
            <span>
              {t("sidebarWidth")} <code className="value-badge">{t("px", { n: prefs.sidebarWidth })}</code>
            </span>
            <input
              type="range"
              min={200}
              max={340}
              step={4}
              value={prefs.sidebarWidth}
              onChange={(e) => set("sidebarWidth", Number(e.target.value))}
            />
          </label>
          <label className="field">
            <span>
              {t("gridSize")} <code className="value-badge">{t("px", { n: prefs.gridSize })}</code>
            </span>
            <input
              type="range"
              min={140}
              max={260}
              step={10}
              value={prefs.gridSize}
              onChange={(e) => set("gridSize", Number(e.target.value))}
            />
          </label>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={prefs.reduceMotion}
            onChange={(e) => set("reduceMotion", e.target.checked)}
          />
          {t("reduceMotion")}
        </label>
        <div className="row">
          <button
            className="btn ghost"
            onClick={() =>
              setPrefs({
                ...DEFAULT_PREFS,
                lang: prefs.lang,
              })
            }
          >
            <Icon name="restore" /> {t("resetAppearance")}
          </button>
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
