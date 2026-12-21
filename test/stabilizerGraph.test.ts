import { beforeAll, describe, expect, it } from "vitest";
import { initGraphSim } from "../src/core/graphsim";
import { ClusterState } from "../src/core/clusterState";
import { canonicalStabilizers } from "../src/core/stabilizer";
import { CLIFFORDS } from "../src/core/clifford";
import { DECORATIONS, LC_RESULT, describeVop, stabilizerGraph, type StabilizerGraph } from "../src/core/stabilizerGraph";

beforeAll(async () => {
  await initGraphSim();
});

// ------------------------------------------------------------ random scripts

/** Small seeded PRNG (mulberry32), so failures can be reproduced. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)];
  const sample = (n: number, k: number) => {
    const xs = [...Array(n).keys()];
    for (let i = 0; i < k; i++) {
      const j = i + Math.floor(next() * (n - i));
      [xs[i], xs[j]] = [xs[j], xs[i]];
    }
    return xs.slice(0, k);
  };
  return { next, int, pick, sample };
}

const SINGLE = ["H", "S", "X", "Y", "Z", "S_DAG", "SQRT_X", "SQRT_X_DAG", "SQRT_Y", "SQRT_Y_DAG", "LCR", "LC"];
const EDGE_EDITS = ["ADD_EDGE", "REMOVE_EDGE", "TOGGLE_EDGE"];

/** A random script mixing gates, graph edits, measurements, fusions, duplication and removal. */
function randomScript(seed: number): string {
  const r = rng(seed);
  let n = r.int(2, 9);
  const lines = [`ADD_NODE ${[...Array(n).keys()].join(" ")}`];
  for (let step = r.int(5, 60); step > 0; step--) {
    const kind = r.next();
    if (kind < 0.3) {
      lines.push(`${r.pick(SINGLE)} ${r.sample(n, r.int(1, Math.min(3, n))).join(" ")}`);
    } else if (kind < 0.5) {
      lines.push(`${r.pick(["CZ", "CX"])} ${r.sample(n, 2).join(" ")}`);
    } else if (kind < 0.7) {
      lines.push(`${r.pick(EDGE_EDITS)} ${r.sample(n, 2).join(" ")}`);
    } else if (kind < 0.85) {
      lines.push(`M${r.pick(["X", "Y", "Z"])}[${r.int(0, 1)}] ${r.int(0, n - 1)}`);
    } else if (kind < 0.92) {
      lines.push(`FUSION_GATE[${r.pick(["XXZZ", "XYYX", "XZZX", "YZZY", "XYYZ", "YXZY"])}] ${r.sample(n, 2).join(" ")}`);
    } else if (kind < 0.96 && n < 14) {
      const qs = r.sample(n, r.int(1, Math.min(3, n))).sort((a, b) => a - b);
      lines.push(`DUPLICATE ${qs.join(" ")}`);
      n += qs.length;
    } else if (n > 3) {
      lines.push(`REMOVE_NODE ${r.int(0, n - 1)}`);
      n--;
    }
  }
  return lines.join("\n");
}

const RANDOM_SCRIPTS = Array.from({ length: 300 }, (_, seed) => randomScript(seed));

// ------------------------------------------------------------ 2x2 complex matrices

type C = [number, number];
type M = [C, C, C, C];
const mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const add = (a: C, b: C): C => [a[0] + b[0], a[1] + b[1]];
const mm = (a: M, b: M): M => [
  add(mul(a[0], b[0]), mul(a[1], b[2])),
  add(mul(a[0], b[1]), mul(a[1], b[3])),
  add(mul(a[2], b[0]), mul(a[3], b[2])),
  add(mul(a[2], b[1]), mul(a[3], b[3])),
];
const r = Math.SQRT1_2;
const G: Record<string, M> = {
  I: [[1, 0], [0, 0], [0, 0], [1, 0]],
  H: [[r, 0], [r, 0], [r, 0], [-r, 0]],
  S: [[1, 0], [0, 0], [0, 0], [0, 1]],
  X: [[0, 0], [1, 0], [1, 0], [0, 0]],
  Y: [[0, 0], [0, -1], [0, 1], [0, 0]],
  Z: [[1, 0], [0, 0], [0, 0], [-1, 0]],
};
const word = (w: string) => [...w].reduce((m, g) => mm(m, G[g]), G.I);
/** √P = exp(-iπ/4 P) = (I - iP)/√2, and √P† = (I + iP)/√2. */
const root = (p: string, sign: number): M => G.I.map(([re], i) => [r * re + sign * r * G[p][i][1], -sign * r * G[p][i][0]]) as M;
for (const p of ["X", "Y", "Z"]) {
  G[`√${p}`] = root(p, 1);
  G[`√${p}†`] = root(p, -1);
}
/** A space-separated product such as "√Z X", read left to right. */
const gates = (w: string) => w.split(" ").reduce((m, g) => mm(m, G[g]), G.I);
/** Equal up to a global phase: |<A, B>| = 2 for unitaries. */
const samePhase = (a: M, b: M) => {
  let re = 0;
  let im = 0;
  for (let i = 0; i < 4; i++) {
    re += a[i][0] * b[i][0] + a[i][1] * b[i][1];
    im += a[i][0] * b[i][1] - a[i][1] * b[i][0];
  }
  return Math.abs(Math.hypot(re, im) - 2) < 1e-9;
};

/** GraphSim VOPs as gate words (matrix products), checked in zhiihan/graphsim. */
const VOP_WORDS: Record<string, string> = {
  IA: "I", XA: "X", YA: "Y", ZA: "Z",
  IB: "HSSHS", XB: "SSS", YB: "S", ZB: "HSSHSSS",
  IC: "HSSHSSH", XC: "HSS", YC: "H", ZC: "SSH",
  ID: "SSSHS", XD: "SSHSH", YD: "SHS", ZD: "HSH",
  IE: "SHSH", XE: "SSHS", YE: "SSSHSH", ZE: "HS",
  IF: "SH", YF: "SHSSHSSH", XF: "SSSH", ZF: "SHSS",
};

/** Rebuild the state from the paper's circuit: |+>, CZ on edges, then Z, S, H. */
function fromGraph(g: StabilizerGraph): ClusterState {
  const s = new ClusterState();
  for (const _ of g.nodes) s.addNode();
  for (const [u, v] of g.edges) s.CZ(u, v);
  g.nodes.forEach((n, j) => {
    if (n.negative) s.Z(j);
    if (n.loop) s.S(j);
    if (n.hollow) s.H(j);
  });
  return s;
}

const dagger = (a: M): M => [
  [a[0][0], -a[0][1]],
  [a[2][0], -a[2][1]],
  [a[1][0], -a[1][1]],
  [a[3][0], -a[3][1]],
];
const scale = (a: M, k: number): M => a.map(([re, im]) => [k * re, k * im]) as M;
const close = (a: M, b: M) => a.every((c, i) => Math.abs(c[0] - b[i][0]) < 1e-9 && Math.abs(c[1] - b[i][1]) < 1e-9);

describe("Clifford table", () => {
  it("lists the 24 VOPs with the checked gate words", () => {
    expect(Object.fromEntries(CLIFFORDS.map((c) => [c.name, c.word]))).toEqual(VOP_WORDS);
  });

  it("√X, √Y and √Z are quarter turns, with √Z = S", () => {
    expect(samePhase(G["√Z"], G.S)).toBe(true);
    for (const p of ["X", "Y", "Z"]) {
      expect(samePhase(mm(G[`√${p}`], G[`√${p}`]), G[p])).toBe(true);
      expect(close(mm(G[`√${p}`], G[`√${p}†`]), G.I)).toBe(true);
    }
  });

  it.each(CLIFFORDS.map((c) => [c.name, c] as const))("%s has the same operator in all three columns", (_, c) => {
    expect(c.sh).toMatch(/^(I|[HS]+)$/);
    expect(samePhase(word(c.sh), word(c.word)), "sh").toBe(true);
    expect(c.gates.split(" ").length).toBeLessThanOrEqual(2);
    expect(samePhase(gates(c.gates), word(c.word)), "gates").toBe(true);
  });

  it.each(CLIFFORDS.map((c) => [c.name, c] as const))("%s conjugates X, Y, Z as listed", (_, c) => {
    const u = word(c.word);
    ["X", "Y", "Z"].forEach((p, i) => {
      const img = c.conj[i];
      const expected = scale(G[img[1]], img[0] === "-" ? -1 : 1);
      expect(close(mm(mm(u, G[p]), dagger(u)), expected), `${c.name}: ${p} -> ${img}`).toBe(true);
    });
  });
});

describe("stabilizer graphs", () => {
  it("LC_RESULT is what local complementation does to each D and F VOP, with S on the neighbours", () => {
    expect(Object.keys(LC_RESULT).sort()).toEqual(CLIFFORDS.map((c) => c.name).filter((v) => !(v in DECORATIONS)).sort());
    for (const [vop, after] of Object.entries(LC_RESULT)) {
      const s = ClusterState.fromGraph(3, [[0, 1], [0, 2]]);
      s.applyVOP(0, vop);
      s.localComplementationRewrite(0);
      expect(s.vertexOperators, vop).toEqual([after, "YB", "YB"]);
      expect(s.edges(), vop).toEqual([[0, 1], [0, 2], [1, 2]]);
      expect(DECORATIONS[after], vop).toBeDefined();
      s.dispose();
    }
  });

  it("describes each VOP as a change to the plain graph-state drawing", () => {
    expect(describeVop("IA")).toBe("none");
    expect(describeVop("YC")).toBe("colour swap");
    expect(describeVop("XE")).toBe("colour swap, loop, sign flip, neighbour sign flip");
    expect(describeVop("ZD")).toBe("local complementation");
    expect(describeVop("ZF")).toBe("local complementation, colour swap, sign flip, neighbour sign flip");
  });

  it("decorations are H^h S^l Z^z X^x for 16 VOPs, and none exists for the other 8", () => {
    for (const [vop, w] of Object.entries(VOP_WORDS)) {
      const dec = DECORATIONS[vop];
      if (/[DF]$/.test(vop)) {
        expect(dec, vop).toBeUndefined();
        for (let i = 0; i < 16; i++) {
          const m = word(`${i & 8 ? "H" : ""}${i & 4 ? "S" : ""}${i & 2 ? "Z" : ""}${i & 1 ? "X" : ""}`);
          expect(samePhase(word(w), m), vop).toBe(false);
        }
        continue;
      }
      const m = word(`${dec.hollow ? "H" : ""}${dec.loop ? "S" : ""}${dec.z ? "Z" : ""}${dec.x ? "X" : ""}`);
      expect(samePhase(word(w), m), vop).toBe(true);
    }
  });

  it.each(CLIFFORDS.map((c) => [c.name] as const))("%s on a plain graph state is drawn as its Help-table description says", (vop) => {
    // Qubit 0 with two plain neighbours, 1 and 2, which are not joined.
    const s = ClusterState.fromGraph(3, [[0, 1], [0, 2]]);
    s.applyVOP(0, vop);
    const g = stabilizerGraph(s);
    const changes = describeVop(vop).split(", ");
    const has = (c: string) => changes.includes(c);
    const lc = has("local complementation");
    expect(g.edges, "edges").toEqual(lc ? [[0, 1], [0, 2], [1, 2]] : [[0, 1], [0, 2]]);
    expect(g.nodes[0], "qubit").toEqual({ hollow: has("colour swap"), loop: has("loop"), negative: has("sign flip") });
    for (const k of [1, 2]) {
      // After LC each neighbour gets an S, which a plain neighbour shows as a loop.
      expect(g.nodes[k], `neighbour ${k}`).toEqual({ hollow: false, loop: lc, negative: has("neighbour sign flip") });
    }
    s.dispose();
  });

  it("every VOP on one qubit and on a line gives the same state", () => {
    for (const vop of Object.keys(VOP_WORDS)) {
      for (const script of [`ADD_NODE[${vop}] 0`, `ADD_NODE 0 1 2\nCZ 0 1 1 2\n`]) {
        const s = ClusterState.fromString(script);
        if (s.numNodes === 3) s.applyVOP(1, vop);
        const g = stabilizerGraph(s);
        const t = fromGraph(g);
        expect(canonicalStabilizers(t.stabilizers), `${vop} ${script}`).toEqual(canonicalStabilizers(s.stabilizers));
        s.dispose();
        t.dispose();
      }
    }
  });

  it.each(RANDOM_SCRIPTS.map((script, i) => [i, script] as const))("random script %i: the drawn graph gives the same state", (_, script) => {
    const s = ClusterState.fromString(script);
    const g = stabilizerGraph(s);
    const t = fromGraph(g);
    expect(canonicalStabilizers(t.stabilizers)).toEqual(canonicalStabilizers(s.stabilizers));
    s.dispose();
    t.dispose();
  });
});

// The drawing rules as seen in ZX colours: a solid node is a green Z spider, a
// hollow one a red X spider, a loop is phase π/2 and a sign is phase π.
describe("ZX colour rules for single-qubit gates", () => {
  type Node = { colour: "green" | "red"; phase: string };
  const PHASE = ["0", "π/2", "π", "3π/2"];
  const draw = (script: string) => {
    const g = stabilizerGraph(ClusterState.fromString(script));
    const nodes: Node[] = g.nodes.map((n) => ({
      colour: n.hollow ? "red" : "green",
      phase: PHASE[(n.negative ? 2 : 0) + (n.loop ? 1 : 0)],
    }));
    const edges = g.edges.map(([a, b]) => (a < b ? `${a}-${b}` : `${b}-${a}`)).sort();
    return { nodes, edges };
  };
  // A star: qubit 0 in the middle, neighbours 1, 2, 3.
  const STAR = "ADD_NODE 0 1 2 3\nCZ 0 1 0 2 0 3";
  const STAR_EDGES = ["0-1", "0-2", "0-3"];
  const green = (phase = "0"): Node => ({ colour: "green", phase });
  const red = (phase = "0"): Node => ({ colour: "red", phase });

  it("on a green node, X puts π on every neighbour", () => {
    expect(draw(`${STAR}\nX 0`)).toEqual({ nodes: [green(), green("π"), green("π"), green("π")], edges: STAR_EDGES });
  });

  it("on a green node, Z, S and S† add their phase to the node itself", () => {
    expect(draw(`${STAR}\nZ 0`).nodes).toEqual([green("π"), green(), green(), green()]);
    expect(draw(`${STAR}\nS 0`).nodes).toEqual([green("π/2"), green(), green(), green()]);
    expect(draw(`${STAR}\nS_DAG 0`).nodes).toEqual([green("3π/2"), green(), green(), green()]);
    for (const g of ["Z", "S", "S_DAG"]) expect(draw(`${STAR}\n${g} 0`).edges).toEqual(STAR_EDGES);
  });

  it("H turns a green node red, and H again turns it back", () => {
    expect(draw(`${STAR}\nH 0`)).toEqual({ nodes: [red(), green(), green(), green()], edges: STAR_EDGES });
    expect(draw(`${STAR}\nH 0\nH 0`)).toEqual({ nodes: [green(), green(), green(), green()], edges: STAR_EDGES });
  });

  it("on a red node, X puts π on the node itself", () => {
    expect(draw(`${STAR}\nH 0\nX 0`)).toEqual({ nodes: [red("π"), green(), green(), green()], edges: STAR_EDGES });
  });

  it("on a red node, Z puts π on every neighbour", () => {
    expect(draw(`${STAR}\nH 0\nZ 0`)).toEqual({ nodes: [red(), green("π"), green("π"), green("π")], edges: STAR_EDGES });
  });

  it("on a red node, S and S† put their phase on every neighbour (and toggle the edges among them)", () => {
    // S after H is a √X-type VOP, drawn with a local complementation at the
    // node: each neighbour gains the phase, and the neighbours' edges toggle.
    const complete = ["0-1", "0-2", "0-3", "1-2", "1-3", "2-3"];
    expect(draw(`${STAR}\nH 0\nS 0`)).toEqual({ nodes: [red(), green("π/2"), green("π/2"), green("π/2")], edges: complete });
    expect(draw(`${STAR}\nH 0\nS_DAG 0`)).toEqual({ nodes: [red(), green("3π/2"), green("3π/2"), green("3π/2")], edges: complete });
    // With one neighbour there is nothing to toggle: only the phase moves.
    expect(draw("ADD_NODE 0 1\nCZ 0 1\nH 0\nS 0")).toEqual({ nodes: [red(), green("π/2")], edges: ["0-1"] });
  });
});
