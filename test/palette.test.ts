import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRESET,
  PRESETS,
  S_CYCLES,
  VOP_NAMES,
  cloneTheme,
  isHex,
  luminance,
  matchPreset,
  oklch,
  parseTheme,
  stabilizerColors,
  textColorOn,
} from "../src/app/palette";
import { CLIFFORDS } from "../src/core/clifford";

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

  // Signed Pauli images [UXU†, UYU†, UZU†] identify a VOP up to a phase.
  const conjOf = (v: string) => CLIFFORDS.find((c) => c.name === v)!.conj;
  const nameOf = (conj: string[]) => CLIFFORDS.find((c) => c.conj.join() === conj.join())!.name;
  const neg = (p: string) => (p[0] === "-" ? "+" : "-") + p[1];
  /** Apply S after a VOP: S X S† = Y, S Y S† = -X, S Z S† = Z. */
  const afterS = (v: string) =>
    nameOf(
      conjOf(v).map((p) => {
        const [g, axis] = [p[0], p[1]];
        const [g2, axis2] = ({ X: ["+", "Y"], Y: ["-", "X"], Z: ["+", "Z"] } as Record<string, string[]>)[axis];
        return (g === g2 ? "+" : "-") + axis2;
      }),
    );
  /** Apply H first: U H X H† U† = U Z U†, U H Y H† U† = -U Y U†, U H Z H† U† = U X U†. */
  const timesH = (v: string) => {
    const [x, y, z] = conjOf(v);
    return nameOf([z, neg(y), x]);
  };

  it("S_CYCLES are the six orbits of S, and cover all 24 VOPs once", () => {
    expect(S_CYCLES.flat().sort()).toEqual([...VOP_NAMES].sort());
    for (const cycle of S_CYCLES) {
      cycle.forEach((v, i) => expect(afterS(v), v).toBe(cycle[(i + 1) % cycle.length]));
    }
    expect(S_CYCLES[0]).toEqual(["IA", "YB", "ZA", "XB"]);
    expect(S_CYCLES[3]).toEqual(["YC", "IF", "ZC", "XF"]);
  });

  it("cycles 0 and 3, 1 and 2, 4 and 5 differ by an H, position by position", () => {
    for (const [i, j] of [[0, 3], [1, 2], [4, 5]]) {
      S_CYCLES[i].forEach((v, pos) => expect(timesH(v), `${v}·H`).toBe(S_CYCLES[j][pos]));
      S_CYCLES[j].forEach((v, pos) => expect(timesH(v), `${v}·H`).toBe(S_CYCLES[i][pos]));
    }
  });

  it("logo presets: darker with each S along a cycle, all 24 distinct", () => {
    for (const key of ["structure", "dark"]) {
      const { vop } = PRESETS[key].theme;
      for (const cycle of S_CYCLES) {
        const l = cycle.map((v) => luminance(vop[v]));
        for (let i = 1; i < l.length; i++) expect(l[i], `${key} ${cycle[i]}`).toBeLessThan(l[i - 1]);
      }
      expect(new Set(VOP_NAMES.map((v) => vop[v])).size, key).toBe(24);
    }
  });

  it("logo presets: darkest shades match the logo's node colours", () => {
    const { vop } = PRESETS.structure.theme;
    // Logo: amber centre #f4b003, ring from violet #7c3aed to emerald #059669.
    const near = (a: string, b: string) => Math.abs(luminance(a) - luminance(b)) < 0.06;
    expect(near(vop.XF, "#f4b003")).toBe(true);
    expect(near(vop.YA, "#7c3aed")).toBe(true);
    expect(near(vop.XD, "#059669")).toBe(true);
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
