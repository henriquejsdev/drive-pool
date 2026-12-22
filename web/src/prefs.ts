// language: TypeScript, file: web/src/prefs.ts
// *Appearance and language live in localStorage (per browser); allocation and update
//  settings live in the daemon's SQLite because they change server behavior.*
import type { Lang } from "./i18n.ts";

export type Theme = "dark" | "light" | "custom";
export type Density = "compact" | "cozy" | "comfortable";
export type FontChoice = "system" | "mono" | "serif";

export interface Prefs {
  lang: Lang;
  theme: Theme;
  accent: string;
  /** custom theme: page background, panel surface and text color */
  background: string;
  panel: string;
  text: string;
  density: Density;
  /** corner radius in px, 0..20 */
  radius: number;
  /** base font size in px, 12..17 */
  fontSize: number;
  font: FontChoice;
  /** sidebar width in px, 200..340 */
  sidebarWidth: number;
  /** minimum width of a grid card in px, 140..260 */
  gridSize: number;
  reduceMotion: boolean;
}

const KEY = "drive-pool:prefs";

export const DEFAULT_PREFS: Prefs = {
  lang: "pt",
  theme: "dark",
  accent: "#7ee081",
  background: "#0e0f12",
  panel: "#14161b",
  text: "#d7dae0",
  density: "cozy",
  radius: 12,
  fontSize: 14,
  font: "system",
  sidebarWidth: 252,
  gridSize: 180,
  reduceMotion: false,
};

export const ACCENT_PRESETS = ["#7ee081", "#5aa9ff", "#ff8a5c", "#c792ff", "#ffd166", "#4ecdc4", "#ff6b9d"];

export interface Palette {
  id: string;
  name: string;
  theme: "dark" | "light";
  accent: string;
  background: string;
  panel: string;
  text: string;
}

export const PALETTES: Palette[] = [
  { id: "emerald", name: "Emerald", theme: "dark", accent: "#7ee081", background: "#0e0f12", panel: "#14161b", text: "#d7dae0" },
  { id: "ocean", name: "Ocean", theme: "dark", accent: "#5aa9ff", background: "#0b1017", panel: "#101824", text: "#d6e0ee" },
  { id: "ember", name: "Ember", theme: "dark", accent: "#ff8a5c", background: "#120e0d", panel: "#1a1513", text: "#e6dcd6" },
  { id: "violet", name: "Violet", theme: "dark", accent: "#c792ff", background: "#100d17", panel: "#16121f", text: "#ded6ee" },
  { id: "amber", name: "Amber", theme: "dark", accent: "#ffd166", background: "#100f0a", panel: "#17150e", text: "#e8e1cf" },
  { id: "paper", name: "Paper", theme: "light", accent: "#2f7d4f", background: "#f7f8fa", panel: "#ffffff", text: "#1f2329" },
  { id: "sky", name: "Sky", theme: "light", accent: "#2563eb", background: "#f5f8fc", panel: "#ffffff", text: "#172033" },
  { id: "rose", name: "Rose", theme: "light", accent: "#c2255c", background: "#fbf6f8", panel: "#ffffff", text: "#2a1a20" },
];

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

// ---------- color helpers (custom theme derives its surfaces from 3 inputs) ----------

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [128, 128, 128];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Blend color `a` toward `b` by t in [0,1]. */
export function mixHex(a: string, b: string, t: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  return rgbToHex([
    ca[0] + (cb[0] - ca[0]) * t,
    ca[1] + (cb[1] - ca[1]) * t,
    ca[2] + (cb[2] - ca[2]) * t,
  ]);
}

function relLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Text color that stays readable on top of the accent. */
export function inkOn(bg: string): string {
  return relLuminance(bg) > 0.4 ? "#0b0f0b" : "#ffffff";
}

const FONTS: Record<FontChoice, string> = {
  system: 'system-ui, "Segoe UI", "Inter", sans-serif',
  mono: 'ui-monospace, "Cascadia Mono", "JetBrains Mono", Consolas, monospace',
  serif: 'Georgia, "Iowan Old Style", "Times New Roman", serif',
};

const DENSITY_VARS: Record<Density, Record<string, string>> = {
  compact: {
    "--row-pad-y": "5px",
    "--cell-pad-x": "8px",
    "--control-pad-y": "5px",
    "--gap": "8px",
  },
  cozy: {
    "--row-pad-y": "8px",
    "--cell-pad-x": "10px",
    "--control-pad-y": "8px",
    "--gap": "12px",
  },
  comfortable: {
    "--row-pad-y": "12px",
    "--cell-pad-x": "12px",
    "--control-pad-y": "10px",
    "--gap": "16px",
  },
};

export function applyPrefs(prefs: Prefs): void {
  const el = document.documentElement;
  const s = el.style;
  el.dataset.theme = prefs.theme;
  el.dataset.density = prefs.density;
  el.dataset.font = prefs.font;
  el.dataset.motion = prefs.reduceMotion ? "reduce" : "full";
  el.lang = prefs.lang;

  s.setProperty("--accent", prefs.accent);
  s.setProperty("--accent-ink", inkOn(prefs.accent));
  s.setProperty("--radius", `${prefs.radius}px`);
  s.setProperty("--radius-sm", `${Math.round(prefs.radius * 0.6)}px`);
  s.setProperty("--pill", `${Math.round(prefs.radius * 3)}px`);
  s.setProperty("--fs", `${prefs.fontSize}px`);
  s.setProperty("--font-ui", FONTS[prefs.font]);
  s.setProperty("--sidebar-w", `${prefs.sidebarWidth}px`);
  s.setProperty("--grid-min", `${prefs.gridSize}px`);

  for (const [k, v] of Object.entries(DENSITY_VARS[prefs.density])) s.setProperty(k, v);

  if (prefs.theme === "custom") {
    const { background, panel, text } = prefs;
    s.setProperty("--bg", background);
    s.setProperty("--panel", panel);
    s.setProperty("--panel-2", mixHex(panel, text, 0.05));
    s.setProperty("--panel-3", mixHex(panel, text, 0.1));
    s.setProperty("--border", mixHex(panel, text, 0.14));
    s.setProperty("--text", text);
    s.setProperty("--muted", mixHex(text, background, 0.4));
  } else {
    for (const k of ["--bg", "--panel", "--panel-2", "--panel-3", "--border", "--text", "--muted"]) {
      s.removeProperty(k);
    }
  }
}
