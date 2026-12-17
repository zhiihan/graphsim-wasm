import { beforeAll, describe, expect, it } from "vitest";
import fixtures from "./fixtures/parity.json";
import { initGraphSim } from "../src/core/graphsim";
import { ClusterState } from "../src/core/clusterState";
import { canonicalStabilizers } from "../src/core/stabilizer";
import { CLIFFORDS } from "../src/core/clifford";
import { DECORATIONS, stabilizerGraph, type StabilizerGraph } from "../src/core/stabilizerGraph";

beforeAll(async () => {
  await initGraphSim();
});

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

  it.each(fixtures.map((f, i) => [i, f.script] as const))("fixture %i: the drawn graph gives the same state", (_, script) => {
    const s = ClusterState.fromString(script);
    const g = stabilizerGraph(s);
    const t = fromGraph(g);
    expect(canonicalStabilizers(t.stabilizers)).toEqual(canonicalStabilizers(s.stabilizers));
    s.dispose();
    t.dispose();
  });
});
