import { describe, expect, it } from "vitest";
import { components, layout, LAYOUT_NAMES, SPACING } from "../src/app/layouts";

const fromEdges = (n: number, edges: [number, number][]) => {
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const [a, b] of edges) adj[a].push(b), adj[b].push(a);
  return adj;
};
const line = (n: number) => fromEdges(n, Array.from({ length: n - 1 }, (_, i) => [i, i + 1] as [number, number]));
const ring = (n: number) => fromEdges(n, Array.from({ length: n }, (_, i) => [i, (i + 1) % n] as [number, number]));
const lattice = (k: number) => {
  const e: [number, number][] = [];
  for (let r = 0; r < k; r++)
    for (let c = 0; c < k; c++) {
      if (c + 1 < k) e.push([r * k + c, r * k + c + 1]);
      if (r + 1 < k) e.push([r * k + c, (r + 1) * k + c]);
    }
  return fromEdges(k * k, e);
};
const d = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const edgeLengths = (adj: number[][], name: (typeof LAYOUT_NAMES)[number]) => {
  const p = layout(name, adj);
  return adj.flatMap((nb, u) => nb.filter((v) => v > u).map((v) => d(p[u], p[v])));
};

describe("layouts", () => {
  it("gives every qubit a finite position, nodes apart", () => {
    for (const name of LAYOUT_NAMES)
      for (const adj of [[], [[]], line(5), ring(6), lattice(3), fromEdges(7, [[0, 1], [2, 3]])]) {
        const p = layout(name, adj);
        expect(p).toHaveLength(adj.length);
        for (const q of p) expect(Number.isFinite(q.x) && Number.isFinite(q.y)).toBe(true);
        for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) expect(d(p[i], p[j])).toBeGreaterThan(SPACING * 0.5);
      }
  });

  it("puts force-directed neighbours one grid cell apart on lines, rings and lattices", () => {
    for (const adj of [line(5), ring(6), lattice(3)])
      for (const len of edgeLengths(adj, "force")) expect(len).toBeCloseTo(SPACING, -1);
  });

  it("draws a line straight and a lattice square", () => {
    const p = layout("force", line(5));
    expect(d(p[0], p[4])).toBeCloseTo(4 * SPACING, 0);
    const q = layout("force", lattice(3));
    expect(d(q[0], q[8])).toBeCloseTo(2 * Math.SQRT2 * SPACING, -1);
  });

  it("is deterministic", () => {
    for (const name of LAYOUT_NAMES) expect(layout(name, lattice(3))).toEqual(layout(name, lattice(3)));
  });

  it("places grid and tree layouts on grid lines, one cell apart", () => {
    for (const name of ["grid", "tree"] as const) {
      for (const p of layout(name, lattice(3))) {
        expect(Math.abs(p.x % 20)).toBe(0);
        expect(Math.abs(p.y % 20)).toBe(0);
      }
    }
    for (const len of edgeLengths(lattice(3), "grid")) expect(len).toBeCloseTo(SPACING);
  });

  it("puts the star's centre in the middle of the rings and on top of the tree", () => {
    const star = fromEdges(5, [[0, 1], [0, 2], [0, 3], [0, 4]]);
    const rings = layout("rings", star);
    for (let i = 1; i < 5; i++) expect(d(rings[0], rings[i])).toBeCloseTo(SPACING);
    const tree = layout("tree", star);
    for (let i = 1; i < 5; i++) expect(tree[i].y - tree[0].y).toBe(SPACING);
  });

  it("finds connected components", () => {
    expect(components(fromEdges(5, [[0, 3], [1, 2]]))).toEqual([[0, 3], [1, 2], [4]]);
  });
});
