import { beforeAll, describe, expect, it } from "vitest";
import { initGraphSim } from "../src/core/graphsim";
import { splitDecomposition } from "../src/core/splitDecomposition";
import { representatives, splitLayout, splitSides, splitText } from "../src/app/splitLayout";
import { layout } from "../src/app/layouts";
import { SessionHost } from "../src/app/sessionHost";

type Edge = [number, number];
const RING_WITH_LEAF: Edge[] = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 4], [0, 5]];
const line = (n: number) => Array.from({ length: n - 1 }, (_, i) => [i, i + 1] as Edge);
const adjacency = (n: number, edges: Edge[]) => {
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const [a, b] of edges) {
    adj[a].push(b);
    adj[b].push(a);
  }
  return adj;
};

beforeAll(async () => {
  await initGraphSim();
});

describe("splitDecomposition", () => {
  it("cuts a leaf off a ring", () => {
    const d = splitDecomposition(6, RING_WITH_LEAF);
    expect(d.nodes.map((x) => [x.kind, x.vertices, x.center])).toEqual([
      ["star", [0, 5, 6], 0],
      ["prime", [1, 2, 3, 4, 7], null],
    ]);
    expect([d.markerPairs, d.splits, d.prime, d.distanceHereditary]).toEqual([[[6, 7]], [[0, 5]], false, false]);
    expect(splitText(d, 0)).toBe("{0, 5} | {1, 2, 3, 4}");
  });

  it("finds no split in a ring, and only stars in a line", () => {
    expect(splitDecomposition(5, [[0, 1], [1, 2], [2, 3], [3, 4], [0, 4]]).prime).toBe(true);
    const d = splitDecomposition(6, line(6));
    expect(d.nodes.map((x) => x.kind)).toEqual(["star", "star", "star", "star"]);
    expect(d.distanceHereditary).toBe(true);
  });

  it("takes both sides of a split from its own component", () => {
    const d = splitDecomposition(9, [...line(4), [4, 5], [5, 6], [6, 7]]);
    expect(d.splits.map((_, k) => splitSides(d, k))).toEqual([
      [[0, 1], [2, 3]],
      [[4, 5], [6, 7]],
    ]);
  });

  it("handles a graph with no qubits", () => {
    expect(splitDecomposition(0, []).nodes).toEqual([]);
  });
});

describe("splitLayout", () => {
  /** Small graphs of every shape, with a fixed seed. */
  const cases: [string, number, Edge[]][] = [
    ["ring with leaf", 6, RING_WITH_LEAF],
    ["line", 12, line(12)],
    ["star", 9, Array.from({ length: 8 }, (_, i) => [0, i + 1] as Edge)],
    ["clique", 6, Array.from({ length: 36 }, (_, k) => [Math.floor(k / 6), k % 6] as Edge).filter(([a, b]) => a < b)],
    ["no edges", 20, []],
    ["one qubit", 1, []],
  ];
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 40; i++) {
    const n = 2 + Math.floor(random() * 14);
    const p = 0.1 + 0.5 * random();
    const edges: Edge[] = [];
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (random() < p) edges.push([a, b]);
    cases.push([`random ${i}`, n, edges]);
  }

  it.each(cases)("%s: boxes and vertices do not overlap", (_, n, edges) => {
    const d = splitDecomposition(n, edges);
    for (const name of ["circle", "grid", "force"] as const)
      for (const aspect of [0.5, 1.6]) {
        const l = splitLayout(d, layout(name, adjacency(n, edges)), aspect);
        l.boxes.forEach((a, i) =>
          l.boxes.slice(i + 1).forEach((b) => {
            expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
          }),
        );
        for (const b of l.boxes) {
          expect(Math.min(b.x, b.y)).toBeGreaterThanOrEqual(0);
          expect(b.x + b.w).toBeLessThanOrEqual(l.width + 1e-6);
          expect(b.y + b.h).toBeLessThanOrEqual(l.height + 1e-6);
        }
        expect([...l.at.keys()].sort((a, b) => a - b)).toEqual(Array.from({ length: n + 2 * d.markerPairs.length }, (_, v) => v));
        d.nodes.forEach((node, i) => {
          const pts = node.vertices.map((v) => l.at.get(v)!);
          pts.forEach((p, k) => {
            expect(p.x >= l.boxes[i].x && p.x <= l.boxes[i].x + l.boxes[i].w && p.y >= l.boxes[i].y && p.y <= l.boxes[i].y + l.boxes[i].h).toBe(true);
            for (const q of pts.slice(k + 1)) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(36);
          });
        });
      }
  });

  it.each(cases)("%s: a node's vertices are vertices of the graph", (_, n, edges) => {
    // With each marker replaced by its representative, a node is an induced subgraph.
    const d = splitDecomposition(n, edges);
    const rep = representatives(d);
    const adj = adjacency(n, edges);
    for (const node of d.nodes) {
      const to = node.vertices.map((v) => rep.get(v) ?? v);
      expect(new Set(to).size).toBe(to.length);
      const joined = new Set(node.edges.map(([a, b]) => `${a} ${b}`));
      node.vertices.forEach((a, i) =>
        node.vertices.slice(i + 1).forEach((b, k) => expect(adj[to[i]].includes(to[i + 1 + k])).toBe(joined.has(`${a} ${b}`))),
      );
    }
  });
});

describe("SessionHost", () => {
  it("decomposes the graph the page draws", () => {
    const host = new SessionHost();
    const call = (method: string, ...args: unknown[]) => host.handle({ id: 1, method, args })!;
    call("loadText", "H 0 1 2 3\nCZ 0 1 1 2 2 3");
    expect(call("sync").state!.split).toBeUndefined();
    expect(call("setSplitShown", true).state!.split!.splits).toEqual([[0, 1]]);
    expect(call("setDrawn", true).state!.split!.splits).toEqual([[0, 1]]);
    // It follows the state, and the state does not follow it.
    call("loadText", "H 0 1 2 3 4\nCZ 0 1 1 2 2 3 3 4 0 4");
    const { state } = call("sync");
    expect(state!.split!.prime).toBe(true);
    expect(state!.adjacency).toEqual([[1, 4], [0, 2], [1, 3], [2, 4], [0, 3]]);
    call("loadText", `H ${Array.from({ length: 301 }, (_, i) => i).join(" ")}`);
    expect(call("sync").state!.split).toBeNull();
  });
});
