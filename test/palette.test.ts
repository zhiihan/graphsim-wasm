import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRESET,
  PRESETS,
  VOP_NAMES,
  cloneTheme,
  drawnAs,
  isHex,
  luminance,
  matchPreset,
  oklch,
  parseTheme,
  stabilizerColors,
  textColorOn,
} from "../src/app/palette";

describe("palette", () => {
  it("every preset has a valid colour for all 24 VOPs", () => {
    expect(VOP_NAMES).toHaveLength(24);
    for (const { theme } of Object.values(PRESETS)) {
      for (const v of VOP_NAMES) expect(isHex(theme.vop[v]), v).toBe(true);
      for (const c of [theme.edge, theme.border, theme.selection, theme.background]) expect(isHex(c)).toBe(true);
    }
  });

  it("shades in each family get darker from A to F", () => {
    for (const key of ["mono"]) {
      const { vop } = PRESETS[key].theme;
      for (const f of ["I", "X", "Y", "Z"]) {
        const l = "ABCDEF".split("").map((s) => luminance(vop[f + s]));
        for (let i = 1; i < l.length; i++) expect(l[i], `${key} ${f}`).toBeLessThan(l[i - 1]);
      }
    }
  });

  it("logo presets: darker with a minus sign or a neighbour sign flip, all 24 distinct", () => {
    for (const key of ["structure", "dark"]) {
      const { vop } = PRESETS[key].theme;
      for (const p of "ABCDEF") {
        const members = VOP_NAMES.filter((v) => v[1] === p);
        const rank = (v: string) => (drawnAs(v).z ? 2 : 0) + (drawnAs(v).x ? 1 : 0);
        const byRank = [...members].sort((a, b) => rank(a) - rank(b));
        expect(byRank.map(rank), `${key} ${p}`).toEqual([0, 1, 2, 3]);
        const l = byRank.map((v) => luminance(vop[v]));
        for (let i = 1; i < l.length; i++) expect(l[i], `${key} ${p}`).toBeLessThan(l[i - 1]);
      }
      expect(new Set(VOP_NAMES.map((v) => vop[v])).size, key).toBe(24);
    }
  });

  it("logo presets: darkest shades match the logo's node colours", () => {
    const { vop } = PRESETS.structure.theme;
    // Logo: amber centre #f4b003, ring from violet #7c3aed to emerald #059669.
    const near = (a: string, b: string) => Math.abs(luminance(a) - luminance(b)) < 0.06;
    expect(near(vop.IC, "#f4b003")).toBe(true);
    expect(near(vop.IB, "#7c3aed")).toBe(true);
    expect(near(vop.XE, "#059669")).toBe(true);
  });

  it("IA is blue and YC is yellow, and the stabilizer graph uses exactly those", () => {
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    for (const key of ["structure", "dark"]) {
      const { vop } = PRESETS[key].theme;
      const [ir, , ib] = rgb(vop.IA);
      const [yr, yg, yb] = rgb(vop.YC);
      expect(ib, key).toBeGreaterThan(ir);
      expect(yr, key).toBeGreaterThan(yb);
      expect(yg, key).toBeGreaterThan(yb);
      expect(stabilizerColors(PRESETS[key].theme)).toEqual({ solid: vop.IA, hollow: vop.YC });
    }
  });

  it("stabilizer colours are VOP colours of the same theme", () => {
    for (const { theme } of Object.values(PRESETS)) {
      const { solid, hollow } = stabilizerColors(theme);
      const vops = Object.values(theme.vop);
      expect(vops).toContain(solid);
      expect(vops).toContain(hollow);
    }
  });

  it("all 24 default colours are distinct", () => {
    const colors = VOP_NAMES.map((v) => PRESETS[DEFAULT_PRESET].theme.vop[v]);
    expect(new Set(colors).size).toBe(24);
  });

  it("converts OKLCH to sRGB", () => {
    expect(oklch(1, 0, 0)).toBe("#ffffff");
    expect(oklch(0, 0, 0)).toBe("#000000");
    expect(oklch(0.628, 0.2577, 29.23)).toBe("#ff0000");
  });

  it("picks readable label colours", () => {
    expect(textColorOn("#ffffff")).toBe("#111111");
    expect(textColorOn("#000000")).toBe("#ffffff");
    expect(textColorOn("#1f3a8a")).toBe("#ffffff");
    expect(textColorOn("#fcd34d")).toBe("#111111");
  });

  it("recognises presets and custom themes", () => {
    expect(matchPreset(PRESETS.dark.theme)).toBe("dark");
    const t = cloneTheme(PRESETS[DEFAULT_PRESET].theme);
    expect(matchPreset(t)).toBe(DEFAULT_PRESET);
    t.vop.IA = "#123456";
    expect(matchPreset(t)).toBeNull();
    expect(PRESETS[DEFAULT_PRESET].theme.vop.IA).not.toBe("#123456");
  });

  it("parses a theme and ignores invalid colours", () => {
    const t = parseTheme({ edge: "#ABCDEF", border: "red", vop: { IA: "#010203", XB: 5, QQ: "#ffffff" } });
    const d = PRESETS[DEFAULT_PRESET].theme;
    expect(t.edge).toBe("#abcdef");
    expect(t.border).toBe(d.border);
    expect(t.vop.IA).toBe("#010203");
    expect(t.vop.XB).toBe(d.vop.XB);
    expect(t.vop.QQ).toBeUndefined();
    expect(parseTheme(null)).toEqual(d);
  });
});
