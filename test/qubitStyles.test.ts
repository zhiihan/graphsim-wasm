import { describe, expect, it } from "vitest";
import {
  POLYGONS,
  cleanLabel,
  expandLabel,
  newStyleId,
  outlineWidth,
  parseStyles,
  starterStyles,
  svgOutline,
  svgShape,
} from "../src/app/qubitStyles";

describe("qubit styles", () => {
  it("starter styles keep the VOP colour", () => {
    const s = starterStyles();
    expect(s.map((x) => x.name)).toEqual(["Input", "Output", "Ancilla"]);
    expect(s.every((x) => x.fill === null)).toBe(true);
  });

  it("parses untrusted style lists", () => {
    expect(parseStyles("nope")).toBeNull();
    const out = parseStyles([
      { id: "a", name: "In", shape: "star", outline: "double", fill: "#AABBCC", label: "x{i}" },
      { id: "a", name: "Repeated id" },
      { id: "b", name: "  ", shape: "star" },
      { id: "c", name: "Bad fields", shape: "blob", outline: "wavy", fill: "red", label: 5 },
      null,
      { name: "no id" },
    ])!;
    expect(out).toEqual([
      { id: "a", name: "In", shape: "star", outline: "double", fill: "#aabbcc", label: "x{i}" },
      { id: "c", name: "Bad fields", shape: "ellipse", outline: "solid", fill: null, label: "" },
    ]);
  });

  it("does not accept prototype keys as shapes", () => {
    expect(parseStyles([{ id: "a", name: "A", shape: "toString", outline: "constructor" }])![0]).toMatchObject({
      shape: "ellipse",
      outline: "solid",
    });
  });

  it("expands {i} and trims labels", () => {
    expect(expandLabel("q{i}/{i}", 7)).toBe("q7/7");
    expect(cleanLabel("  hello  ")).toBe("hello");
    expect(cleanLabel("x".repeat(40))).toHaveLength(12);
  });

  it("makes fresh ids", () => {
    const s = starterStyles();
    const id = newStyleId(s);
    expect(s.some((x) => x.id === id)).toBe(false);
    expect(newStyleId([...s, { ...s[0], id: "s4" }])).toBe("s5");
  });

  it("polygons fill the unit square like Cytoscape's", () => {
    for (const p of Object.values(POLYGONS)) {
      const xs = p!.filter((_, i) => i % 2 === 0);
      const ys = p!.filter((_, i) => i % 2 === 1);
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2);
      expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(2);
      expect(Math.min(...ys)).toBeGreaterThanOrEqual(-1 - 1e-9);
    }
    expect(POLYGONS.star).toHaveLength(20);
  });

  it("draws SVG shapes and outlines", () => {
    expect(svgShape("ellipse", 0, 0, 10, 'fill="red"')).toBe('<circle cx="0" cy="0" r="10" fill="red"/>');
    expect(svgShape("diamond", 0, 0, 10)).toContain('points="0,10 10,0 0,-10 -10,0"');
    expect(svgOutline("rectangle", "dashed", 0, 0, 10, "#000", "#fff")).toContain("stroke-dasharray");
    expect(svgOutline("hexagon", "double", 0, 0, 10, "#000", "#fff").match(/<polygon/g)).toHaveLength(2);
    expect(svgOutline("star", "none", 0, 0, 10, "#000", "#fff")).toContain('stroke="none"');
    expect(outlineWidth("none")).toBe(0);
    expect(outlineWidth("double")).toBeGreaterThanOrEqual(3);
  });
});
