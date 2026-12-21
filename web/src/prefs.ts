// language: TypeScript, file: web/src/prefs.ts
// *Appearance and language live in localStorage (per browser); allocation and update
//  settings live in the daemon's SQLite because they change server behavior.*
import type { Lang } from "./i18n.ts";

export type Theme = "dark" | "light" | "custom";

export interface Prefs {
  lang: Lang;
  theme: Theme;
  accent: string;
  background: string;
}

const KEY = "drive-pool:prefs";

export const DEFAULT_PREFS: Prefs = {
  lang: "pt",
  theme: "dark",
  accent: "#7ee081",
  background: "#0e0f12",
};

export const ACCENT_PRESETS = ["#7ee081", "#5aa9ff", "#ff8a5c", "#c792ff", "#ffd166"];

export function loadPrefs(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: Prefs): void {
  localStorage.setItem(KEY, JSON.stringify(prefs));
}

export function applyPrefs(prefs: Prefs): void {
  const el = document.documentElement;
  el.dataset.theme = prefs.theme;
  el.style.setProperty("--accent", prefs.accent);
  if (prefs.theme === "custom") el.style.setProperty("--bg", prefs.background);
  else el.style.removeProperty("--bg");
}
