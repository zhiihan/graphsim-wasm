import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRESET,
  PRESETS,
  VOP_NAMES,
  cloneTheme,
  drawingOf,
  isHex,
  luminance,
  matchPreset,
  oklch,
  parseTheme,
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

  it("drawing presets: one hue per drawing family, darker by rank", () => {
    const families = { plain: [] as string[], hollow: [] as string[], lc: [] as string[] };
    for (const v of VOP_NAMES) families[drawingOf(v).family].push(v);
    expect(families.plain.map((v) => v[1]).sort().join("")).toBe("AAAABBBB");
    expect(families.hollow.map((v) => v[1]).sort().join("")).toBe("CCCCEEEE");
    expect(families.lc.map((v) => v[1]).sort().join("")).toBe("DDDDFFFF");
    for (const key of ["stabilizer", "dark"]) {
      const { vop } = PRESETS[key].theme;
      for (const members of Object.values(families)) {
        const byRank = [...members].sort((a, b) => drawingOf(a).rank - drawingOf(b).rank);
        expect(byRank.map((v) => drawingOf(v).rank)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
        const l = byRank.map((v) => luminance(vop[v]));
        for (let i = 1; i < l.length; i++) expect(l[i], `${key} ${byRank[i]}`).toBeLessThan(l[i - 1]);
      }
      expect(new Set(VOP_NAMES.map((v) => vop[v])).size, key).toBe(24);
    }
  });

  it("drawing ranks follow the phase: IA plain with no phase, YB plain with a loop", () => {
    expect(drawingOf("IA")).toEqual({ family: "plain", rank: 0 });
    expect(drawingOf("YB")).toEqual({ family: "plain", rank: 2 });
    expect(drawingOf("YC")).toEqual({ family: "hollow", rank: 0 });
    expect(drawingOf("ZD")).toEqual({ family: "lc", rank: 0 });
    expect(drawingOf("IF")).toEqual({ family: "lc", rank: 4 });
    expect(drawingOf("ZF")).toEqual({ family: "lc", rank: 7 });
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
