// Colour themes for the graph: one colour per vertex operator (VOP), plus the
// edge, node outline, selection and canvas colours. Pure data and colour maths,
// no DOM, so it can be tested.

import { DECORATIONS, LC_RESULT } from "../core/stabilizerGraph";

/** The 24 VOP names, grouped by family (I, X, Y, Z) and shade (A–F). */
export const VOP_FAMILIES = ["I", "X", "Y", "Z"] as const;
export const VOP_SHADES = ["A", "B", "C", "D", "E", "F"] as const;
export const VOP_NAMES: string[] = VOP_FAMILIES.flatMap((f) => VOP_SHADES.map((s) => f + s));

export interface Theme {
  /** Fill colour for each VOP name. */
  vop: Record<string, string>;
  edge: string;
  border: string;
  selection: string;
  background: string;
}

/** Keys of a Theme other than `vop`, with their labels in the UI. */
export const UI_COLORS = {
  edge: "Edges",
  border: "Node outline",
  selection: "Selection",
  background: "Background",
} as const satisfies Record<Exclude<keyof Theme, "vop">, string>;

// ------------------------------------------------------------ colour maths

const HEX = /^#[0-9a-f]{6}$/i;

export function isHex(c: unknown): c is string {
  return typeof c === "string" && HEX.test(c);
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** WCAG relative luminance of a #rrggbb colour. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Black or white, whichever is easier to read on `fill`. */
export function textColorOn(fill: string): string {
  const l = luminance(fill);
  const dark = 0.0080; // luminance of #111
  return contrast(l, 1) > contrast(l, dark) ? "#ffffff" : "#111111";
}

/** OKLCH (L 0–1, C, hue in degrees) to linear sRGB. */
function oklchToLinear(l: number, c: number, h: number): [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
}

/** OKLCH to #rrggbb, lowering chroma until the colour fits in sRGB. */
export function oklch(l: number, c: number, h: number): string {
  const inGamut = (rgb: number[]) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);
  let rgb = oklchToLinear(l, c, h);
  if (!inGamut(rgb)) {
    let lo = 0;
    let hi = c;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinear(l, mid, h))) lo = mid;
      else hi = mid;
    }
    rgb = oklchToLinear(l, lo, h);
  }
  return (
    "#" +
    rgb
      .map((v) => Math.round(Math.min(1, Math.max(0, fromLinear(v))) * 255).toString(16).padStart(2, "0"))
      .join("")
  );
}

/**
 * Six shades of one hue, light (A) to dark (F), evenly spaced in perceived
 * lightness. Chroma peaks in the middle shades so light and dark ends stay soft.
 * `hueShift` turns the hue towards the dark end (yellow goes muddy without it).
 */
export function ramp(hue: number, chroma: number, light = 0.9, dark = 0.4, hueShift = 0): string[] {
  return VOP_SHADES.map((_, i) => {
    const t = i / (VOP_SHADES.length - 1);
    const l = light + (dark - light) * t;
    const c = chroma * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, t * 1.15)));
    return oklch(l, c, hue + hueShift * t);
  });
}

function fromRamps(ramps: Record<(typeof VOP_FAMILIES)[number], string[]>): Record<string, string> {
  const vop: Record<string, string> = {};
  for (const f of VOP_FAMILIES) VOP_SHADES.forEach((s, i) => (vop[f + s] = ramps[f][i]));
  return vop;
}

/**
 * How a VOP looks in the stabilizer graph: its decoration there, or for a
 * permutation D or F VOP (which needs a local complementation first) the
 * decoration it has after one.
 */
export function drawnAs(vop: string) {
  return DECORATIONS[vop] ?? DECORATIONS[LC_RESULT[vop]];
}

/**
 * Colour by the stabilizer graph drawing. The permutation symbol (A–F) picks
 * the hue, so the families follow the drawing:
 * - filled nodes: A (plain), B (loop) and D (plain after a local
 *   complementation), in neighbouring hues;
 * - hollow nodes: C (plain), E (loop) and F (plain after a local
 *   complementation), in neighbouring hues of their own.
 * Filled and hollow nodes share no hue. Within a permutation the shade
 * follows the drawn node: a minus sign darkens it, and so does a sign flip on
 * the neighbours, a little less. IA is a plain filled node, YC a plain hollow
 * node, and both are the lightest of their permutation.
 * `hues` is [hue, chroma, lightness of the darkest shade] per permutation A–F.
 */
function byDrawing(hues: [number, number, number][], light = 0.86): Record<string, string> {
  const vop: Record<string, string> = {};
  for (const v of VOP_NAMES) {
    const dec = drawnAs(v);
    const t = ((dec.z ? 2 : 0) + (dec.x ? 1 : 0)) / 3;
    const [h, c, dark] = hues[VOP_SHADES.indexOf(v[1] as (typeof VOP_SHADES)[number])];
    vop[v] = oklch(light + (dark - light) * t, c * (0.7 + 0.3 * t), h);
  }
  return vop;
}

/**
 * The GraphSim logo's colours as [hue, chroma, lightness of the darkest
 * shade] per permutation A–F. Filled nodes take the cool half of the ring:
 * A blue, B violet, D cerulean. Hollow nodes take the amber of the logo's
 * centre node (#f4b003) for C, and emerald and teal from the other end of the
 * ring for E and F. The darkest shade is close to the logo's own colours.
 */
const LOGO_HUES: [number, number, number][] = [
  [260.5, 0.217, 0.555], // A blue
  [293, 0.247, 0.54], // B violet
  [80.5, 0.165, 0.78], // C amber
  [228, 0.187, 0.57], // D cerulean
  [163, 0.127, 0.6], // E emerald
  [195.5, 0.157, 0.58], // F teal
];

// ------------------------------------------------------------ presets

/**
 * ZX-calculus colours for the stabilizer graph. The spider colours are the
 * ones zxcalculus.com suggests for papers (https://zxcalculus.com/accessibility.html):
 * Z spiders green RGB(216, 248, 216), X spiders red RGB(232, 165, 165).
 * Edges are blue, as Hadamard edges are drawn in ZX tools.
 */
export const ZX_COLORS = { z: "#d8f8d8", x: "#e8a5a5", edge: "#0088ff" } as const;

/**
 * The stabilizer graph with ZX mode off takes two of the theme's own VOP
 * colours, so its colours are always a subset of VOP mode's: a solid node is
 * IA (the plain filled node) and a hollow node YC (the plain hollow node).
 * In the default palette those are a pastel blue and a pastel yellow.
 */
export function stabilizerColors(t: Theme): { solid: string; hollow: string } {
  return { solid: t.vop.IA, hollow: t.vop.YC };
}

/**
 * Noise in a circuit shot: an amber halo on a qubit that carries Pauli noise,
 * and grey for a lost qubit. Fixed, so they read the same in every theme and
 * stay apart from the selection colour.
 */
export const NOISE_COLORS = { error: "#f59e0b", lost: "#9ca3af" } as const;

export interface Preset {
  name: string;
  theme: Theme;
}

export const PRESETS: Record<string, Preset> = {
  structure: {
    name: "GraphSim logo",
    // Hue by permutation, shade by the drawn minus sign: see byDrawing and
    // LOGO_HUES. Filled nodes are blue, violet and cerulean (A, B, D), hollow
    // nodes amber, emerald and teal (C, E, F).
    theme: {
      vop: byDrawing(LOGO_HUES),
      edge: "#94a3b8",
      border: "#334155",
      selection: "#f43f5e",
      background: "#ffffff",
    },
  },
  dark: {
    name: "GraphSim logo (dark)",
    // The same hues on the dark canvas, a step lighter so the darkest shade
    // stays clear of the background.
    theme: {
      vop: byDrawing(
        LOGO_HUES.map(([h, c, d]) => [h, c, d + 0.08]),
        0.9,
      ),
      edge: "#64748b",
      border: "#e2e8f0",
      selection: "#fb7185",
      background: "#0f172a",
    },
  },
  mono: {
    name: "Greyscale (print)",
    theme: {
      vop: fromRamps({
        I: ramp(0, 0, 0.97, 0.55),
        X: ramp(0, 0, 0.9, 0.48),
        Y: ramp(0, 0, 0.83, 0.41),
        Z: ramp(0, 0, 0.76, 0.34),
      }),
      edge: "#555555",
      border: "#000000",
      selection: "#d00000",
      background: "#ffffff",
    },
  },
};

export const DEFAULT_PRESET = "structure";

export function cloneTheme(t: Theme): Theme {
  return { ...t, vop: { ...t.vop } };
}

/** The preset key whose colours equal `t`, or null for a custom theme. */
export function matchPreset(t: Theme): string | null {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  for (const [key, { theme }] of Object.entries(PRESETS)) {
    const keys = Object.keys(UI_COLORS) as (keyof typeof UI_COLORS)[];
    if (keys.every((k) => same(theme[k], t[k])) && VOP_NAMES.every((v) => same(theme.vop[v], t.vop[v]))) return key;
  }
  return null;
}

/**
 * Read a theme from untrusted JSON (local storage or a file). Missing or
 * invalid colours fall back to the default preset.
 */
export function parseTheme(data: unknown): Theme {
  const t = cloneTheme(PRESETS[DEFAULT_PRESET].theme);
  if (!data || typeof data !== "object") return t;
  const d = data as Record<string, unknown>;
  for (const k of Object.keys(UI_COLORS) as (keyof typeof UI_COLORS)[]) {
    if (isHex(d[k])) t[k] = d[k].toLowerCase();
  }
  const vop = d.vop;
  if (vop && typeof vop === "object") {
    for (const v of VOP_NAMES) {
      const c = (vop as Record<string, unknown>)[v];
      if (isHex(c)) t.vop[v] = c.toLowerCase();
    }
  }
  return t;
}
