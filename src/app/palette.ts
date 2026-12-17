// Colour themes for the graph: one colour per vertex operator (VOP), plus the
// edge, node outline, selection and canvas colours. Pure data and colour maths,
// no DOM, so it can be tested.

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
 * Colour by the Clifford structure of Anders' thesis (Table 2.1): the
 * permutation symbol (A–F, how X, Y, Z are permuted) picks the hue, and the
 * sign symbol (I, X, Y, Z, which signs flip) picks the shade, I lightest.
 * `hues` is [hue, chroma] per permutation A–F.
 */
function byPermutation(hues: [number, number][], light = 0.92, dark = 0.5): Record<string, string> {
  const vop: Record<string, string> = {};
  VOP_FAMILIES.forEach((f, row) => {
    const l = light + ((dark - light) * row) / (VOP_FAMILIES.length - 1);
    VOP_SHADES.forEach((s, col) => {
      const [h, c] = hues[col];
      vop[f + s] = oklch(l, c * (0.6 + 0.4 * (row / (VOP_FAMILIES.length - 1))), h);
    });
  });
  return vop;
}

// ------------------------------------------------------------ presets

export interface Preset {
  name: string;
  theme: Theme;
}

/** The Dash app's palette (figure_2d.py). */
const CLASSIC_VOP: Record<string, string> = {
  IA: "#93C5FD", IB: "#60A5FA", IC: "#3B82F6", ID: "#2563EB", IE: "#1D4ED8", IF: "#1F3A8A",
  XA: "#6EE7B7", XB: "#34D399", XC: "#10B981", XD: "#059669", XE: "#166534", XF: "#14532D",
  YA: "#FCD34D", YB: "#FBBF24", YC: "#F59E0B", YD: "#EA580C", YE: "#C2410C", YF: "#9A3412",
  ZA: "#DDD6FE", ZB: "#C084FC", ZC: "#A855F7", ZD: "#9333EA", ZE: "#7E22CE", ZF: "#581C87",
};

export const PRESETS: Record<string, Preset> = {
  structure: {
    name: "By Clifford structure",
    // A: no permutation (Pauli only), grey. B: X↔Y, Z fixed (S-like), blue.
    // C: X↔Z (H-like), amber. D: Y↔Z (√X-like), green. E and F: the two
    // 3-cycles (inverses of each other), rose and violet.
    theme: {
      vop: byPermutation([
        [250, 0.02],
        [250, 0.14],
        [70, 0.15],
        [150, 0.13],
        [10, 0.15],
        [300, 0.15],
      ]),
      edge: "#94a3b8",
      border: "#334155",
      selection: "#f43f5e",
      background: "#f8fafc",
    },
  },
  families: {
    name: "By sign symbol",
    // Blue, teal, amber and violet, each an even OKLCH ramp, so every family
    // has the same lightness steps and no shade jumps out.
    theme: {
      vop: fromRamps({ I: ramp(250, 0.13), X: ramp(175, 0.11), Y: ramp(85, 0.16, 0.9, 0.4, -45), Z: ramp(305, 0.15) }),
      edge: "#94a3b8",
      border: "#334155",
      selection: "#f43f5e",
      background: "#f8fafc",
    },
  },
  classic: {
    name: "Classic (Dash app)",
    theme: { vop: CLASSIC_VOP, edge: "#6b7280", border: "#000000", selection: "#dc3545", background: "#f8f9fa" },
  },
  colorblind: {
    name: "Colour-blind safe",
    // Okabe–Ito hues: blue, bluish green, orange, reddish purple.
    theme: {
      vop: fromRamps({ I: ramp(245, 0.12), X: ramp(165, 0.1), Y: ramp(75, 0.15, 0.9, 0.4, -30), Z: ramp(345, 0.13) }),
      edge: "#7a7a7a",
      border: "#000000",
      selection: "#e69f00",
      background: "#ffffff",
    },
  },
  pastel: {
    name: "Pastel",
    theme: {
      vop: fromRamps({
        I: ramp(240, 0.08, 0.95, 0.6),
        X: ramp(160, 0.08, 0.95, 0.6),
        Y: ramp(85, 0.1, 0.95, 0.62),
        Z: ramp(330, 0.08, 0.95, 0.6),
      }),
      edge: "#b8b8c8",
      border: "#6b6b80",
      selection: "#ff6b81",
      background: "#fdfcfb",
    },
  },
  dark: {
    name: "Dark",
    theme: {
      vop: fromRamps({
        I: ramp(250, 0.14, 0.92, 0.5),
        X: ramp(175, 0.12, 0.92, 0.5),
        Y: ramp(88, 0.16, 0.92, 0.52, -40),
        Z: ramp(305, 0.15, 0.92, 0.5),
      }),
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
