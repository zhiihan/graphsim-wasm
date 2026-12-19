import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { initGraphSim } from "../src/core/graphsim";
import { ClusterState } from "../src/core/clusterState";
import { stabilizerGraph } from "../src/core/stabilizerGraph";
import { toPyzxJSON, toTikz, zxDiagram } from "../src/core/zxExport";
import { defaultPositions } from "../src/app/session";

// The cases below are built when the file loads, so GraphSim must be ready first.
await initGraphSim();

type C = [number, number];

/**
 * The state of a PyZX JSON export, read back by the rules of ZX: an X spider
 * is a Z spider with an H on each leg. Each spider then has an H on its
 * output if it is red, and each edge is a CZ exactly when it carries an odd
 * number of H (its own, plus one per red end). Returns the normalised state
 * vector, qubit 0 the most significant bit, as PyZX orders outputs.
 */
function stateOf(json: string): C[] {
  const g = JSON.parse(json);
  const n: number = g.outputs.length;
  const kind: Record<number, number> = {};
  const phase: Record<number, number> = {};
  for (const v of g.vertices) {
    kind[v.id] = v.t;
    phase[v.id] = { undefined: 0, "π/2": 1, π: 2, "3π/2": 3 }[v.phase as string]!;
  }
  // Output i is vertex n + i, joined by a plain wire to spider i.
  g.outputs.forEach((o: number, i: number) => expect(o).toBe(n + i));
  const cz: [number, number][] = [];
  for (const [s, t, type] of g.edges) {
    if (t >= n) {
      expect([s, t - n, type]).toEqual([t - n, s, 1]);
      continue;
    }
    const h = (type === 2 ? 1 : 0) + (kind[s] === 2 ? 1 : 0) + (kind[t] === 2 ? 1 : 0);
    // Two H in a row cancel; an even count would merge the spiders, which the export never needs.
    expect(h % 2).toBe(1);
    cz.push([s, t]);
  }
  // Z^z S^l CZ |+>, then H on the red qubits.
  let psi: C[] = Array.from({ length: 2 ** n }, (_, x) => {
    let q = 0;
    for (const [s, t] of cz) if ((x >> (n - 1 - s)) & (x >> (n - 1 - t)) & 1) q += 2;
    for (let i = 0; i < n; i++) if ((x >> (n - 1 - i)) & 1) q += phase[i];
    const a = (q * Math.PI) / 2;
    return [Math.cos(a) / Math.sqrt(2 ** n), Math.sin(a) / Math.sqrt(2 ** n)];
  });
  for (let i = 0; i < n; i++) {
    if (kind[i] !== 2) continue;
    const bit = 1 << (n - 1 - i);
    const next = psi.map((): C => [0, 0]);
    psi.forEach(([re, im], x) => {
      const r = Math.SQRT1_2;
      next[x & ~bit][0] += r * re;
      next[x & ~bit][1] += r * im;
      const s = x & bit ? -r : r;
      next[x | bit][0] += s * re;
      next[x | bit][1] += s * im;
    });
    psi = next;
  }
  return psi;
}

/** P|psi> for a stabilizer string such as "-XZI", qubit 0 first. */
function applyPauli(p: string, psi: C[]): C[] {
  const n = p.length - 1;
  const out = psi.map((): C => [0, 0]);
  psi.forEach(([re, im], x) => {
    let y = x;
    let q = p[0] === "-" ? 2 : 0; // phase in units of π/2
    for (let i = 0; i < n; i++) {
      const bit = 1 << (n - 1 - i);
      const one = (x & bit) !== 0;
      const op = p[i + 1];
      if (op === "X" || op === "Y") y ^= bit;
      if (op === "Z" && one) q += 2;
      if (op === "Y") q += one ? 3 : 1; // Y|0> = i|1>, Y|1> = -i|0>
    }
    const a = (q * Math.PI) / 2;
    out[y] = [re * Math.cos(a) - im * Math.sin(a), re * Math.sin(a) + im * Math.cos(a)];
  });
  return out;
}

const close = (a: C[], b: C[]) => a.every(([re, im], i) => Math.abs(re - b[i][0]) < 1e-9 && Math.abs(im - b[i][1]) < 1e-9);

describe("ZX export", () => {
  const cases = Array.from({ length: 200 }, (_, seed) => {
    const n = 1 + (seed % 8);
    const s = ClusterState.randomGraph(n, 0.5, true);
    const g = stabilizerGraph(s);
    const d = zxDiagram(g, defaultPositions(n));
    return { seed, n, s, g, d, json: toPyzxJSON(d) };
  });

  it.each(cases.map((c) => [c.seed, c] as const))("random state %i: the PyZX graph is the same state", (_, c) => {
    const psi = stateOf(c.json);
    const norm = psi.reduce((t, [re, im]) => t + re * re + im * im, 0);
    expect(norm).toBeCloseTo(1, 9);
    for (const p of c.s.stabilizers) expect(close(applyPauli(p, psi), psi)).toBe(true);
  });

  it("covers graphs that needed a local complementation to draw", () => {
    expect(cases.filter((c) => c.g.rewrites.length).length).toBeGreaterThan(20);
  });

  it("writes PyZX format version 2 with positions, phases and the normalising scalar", () => {
    const s = ClusterState.fromString("ADD_NODE 0 1 2\nCZ 0 1\nCZ 1 2\nS 0\nZ 1\nH 2");
    const d = zxDiagram(stabilizerGraph(s), [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 50 },
    ]);
    const j = JSON.parse(toPyzxJSON(d));
    expect(j.version).toBe(2);
    expect(j.backend).toBe("simple");
    expect(j.inputs).toEqual([]);
    expect(j.outputs).toEqual([3, 4, 5]);
    expect(j.scalar).toEqual({ power2: -1, phase: "0" });
    expect(j.vertices.slice(0, 3)).toEqual([
      { id: 0, t: 1, pos: [0, 0], phase: "π/2" },
      { id: 1, t: 1, pos: [2, 0], phase: "π" },
      { id: 2, t: 2, pos: [2, 1] },
    ]);
    // Z-Z is a Hadamard edge (2), Z-X a plain wire (1).
    expect(j.edges.slice(0, 2)).toEqual([
      [0, 1, 2],
      [1, 2, 1],
    ]);
  });

  it("writes a TikZ picture with PyZX/TikZiT style names", () => {
    const s = ClusterState.fromString("ADD_NODE 0 1\nCZ 0 1\nS 0\nH 1");
    const tex = toTikz(zxDiagram(stabilizerGraph(s), defaultPositions(2)));
    expect(tex).toContain("\\documentclass[tikz]{standalone}");
    expect(tex).toContain("\\node [style=Z phase dot] (0) at (0.00, 1.60) {$\\frac{\\pi}{2}$};");
    expect(tex).toContain("\\node [style=X dot] (1) at (0.00, -1.60) {};");
    expect(tex).toContain("\\draw (0) to (1);");
    expect(tex).toContain("\\draw (0) to (2);");
    expect(tex).not.toContain("hadamard edge] (0) to (1)");
  });

  // Cases for test/pyzx_roundtrip.py, which loads them with PyZX itself.
  it.runIf(process.env.PYZX_CASES)("writes cases for the PyZX round trip", () => {
    const out = cases.map((c) => ({ json: c.json, stabilizers: c.s.stabilizers }));
    writeFileSync(process.env.PYZX_CASES!, JSON.stringify(out));
  });
});
