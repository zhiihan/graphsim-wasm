// The Notation tab's colours: a preset, or any colour changed by hand. Kept
// in local storage.

import type { Page } from "./page";
import {
  DEFAULT_PRESET,
  PRESETS,
  UI_COLORS,
  VOP_NAMES,
  cloneTheme,
  luminance,
  matchPreset,
  parseTheme,
  type Theme,
} from "./palette";
import { $, download } from "./util";

export function setupColours({ view, show }: Page): void {
  const THEME_KEY = "graphsim-wasm.theme";
  const presetSelect = $<HTMLSelectElement>("#palette-preset");
  for (const [key, { name }] of Object.entries(PRESETS)) presetSelect.add(new Option(name, key));
  const customOption = new Option("Custom", "custom");
  customOption.disabled = true;
  presetSelect.add(customOption);

  const colorInputs = new Map<string, HTMLInputElement>();
  const swatch = (parent: HTMLElement, key: string, label: string) => {
    const wrap = document.createElement("label");
    const input = document.createElement("input");
    input.type = "color";
    input.title = `Colour for ${label}`;
    input.addEventListener("input", () => {
      const t = view.colors;
      if (key.startsWith("vop:")) t.vop[key.slice(4)] = input.value;
      else t[key as keyof typeof UI_COLORS] = input.value;
      applyTheme(t);
    });
    wrap.append(input, label);
    parent.append(wrap);
    colorInputs.set(key, input);
  };
  for (const [key, label] of Object.entries(UI_COLORS)) swatch($("#ui-colors"), key, label);
  for (const vop of VOP_NAMES) swatch($("#legend"), `vop:${vop}`, vop);

  const applyTheme = (t: Theme, save = true) => {
    view.setTheme(t);
    const root = document.documentElement.style;
    root.setProperty("--graph-bg", t.background);
    const dark = luminance(t.background) < 0.2;
    root.setProperty("--grid-minor-line", dark ? "rgba(255, 255, 255, 0.04)" : "rgba(0, 0, 0, 0.03)");
    root.setProperty("--grid-major-line", dark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.07)");
    root.setProperty("--swatch-border", t.border);
    for (const [key, input] of colorInputs) {
      input.value = key.startsWith("vop:") ? t.vop[key.slice(4)] : t[key as keyof typeof UI_COLORS];
    }
    presetSelect.value = matchPreset(t) ?? "custom";
    if (!save) return;
    try {
      if (matchPreset(t) === DEFAULT_PRESET) localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, JSON.stringify(t));
    } catch {
      // Storage can be unavailable (private mode); the colours still apply.
    }
  };

  presetSelect.addEventListener("change", () => {
    const preset = PRESETS[presetSelect.value];
    if (preset) applyTheme(cloneTheme(preset.theme));
  });
  $("#palette-reset").addEventListener("click", () => applyTheme(cloneTheme(PRESETS[DEFAULT_PRESET].theme)));
  $("#palette-save").addEventListener("click", () => download("palette.json", JSON.stringify(view.colors, null, 1), "application/json"));
  $<HTMLInputElement>("#palette-file").addEventListener("change", async (e) => {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = "";
    if (!f) return;
    try {
      applyTheme(parseTheme(JSON.parse(await f.text())));
      show({ ok: true, message: `Loaded colours from ${f.name}` });
    } catch {
      show({ ok: false, message: "Error: that file is not a palette JSON file" });
    }
  });

  let saved: Theme = cloneTheme(PRESETS[DEFAULT_PRESET].theme);
  try {
    const raw = localStorage.getItem(THEME_KEY);
    if (raw) saved = parseTheme(JSON.parse(raw));
  } catch {
    // Ignore unreadable storage and use the default.
  }
  applyTheme(saved, false);
}
