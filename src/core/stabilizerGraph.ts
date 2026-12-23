// Stabilizer graphs in the notation of Elliott, Eastin and Caves,
// "Graphical description of the action of Clifford operators on stabilizer
// states", quant-ph/0703278.
//
// A stabilizer graph stands for the circuit: |+> on every qubit, CZ on every
// edge, then on each qubit Z (drawn as a minus sign), S (a loop) and H (a
// hollow node), in that order. GraphSim stores the state as
// (⊗_j C_j)|G> with a local Clifford C_j per qubit, so a qubit can be drawn
// directly when C_j = H^h S^l Z^z P for a Pauli P. P is absorbed into signs:
// on a graph state X_j = Z_N(j) and Z_j is a sign on j itself.
//
// That covers 16 of the 24 VOPs: the permutation symbols A, B, C and E in
// Anders' notation. VOPs with permutation D or F need another graph for the
// same state, which local complementation with compensating Cliffords gives.

import type { ClusterState, Edge } from "./clusterState";

interface Decoration {
  hollow: boolean;
  loop: boolean;
  /** Z in C_j = H^h S^l Z^z X^x. */
  z: boolean;
  /** X in C_j: flips the signs of the neighbors. */
  x: boolean;
}

const d = (h: number, l: number, z: number, x: number): Decoration => ({ hollow: !!h, loop: !!l, z: !!z, x: !!x });

/**
 * C = H^h S^l Z^z X^x up to a global phase, for the VOPs where that exists.
 * Checked against the matrices in test/stabilizerGraph.test.ts.
 */
export const DECORATIONS: Record<string, Decoration> = {
  IA: d(0, 0, 0, 0), XA: d(0, 0, 0, 1), YA: d(0, 0, 1, 1), ZA: d(0, 0, 1, 0),
  IB: d(0, 1, 1, 1), XB: d(0, 1, 1, 0), YB: d(0, 1, 0, 0), ZB: d(0, 1, 0, 1),
  IC: d(1, 0, 1, 1), XC: d(1, 0, 1, 0), YC: d(1, 0, 0, 0), ZC: d(1, 0, 0, 1),
  IE: d(1, 1, 1, 0), XE: d(1, 1, 1, 1), YE: d(1, 1, 0, 1), ZE: d(1, 1, 0, 0),
};

/**
 * What local complementation at a qubit with a D or F VOP turns that VOP
 * into. The neighbours' VOPs each gain an S, applied first, and the edges
 * among the neighbours are toggled. Checked in test/stabilizerGraph.test.ts.
 */
export const LC_RESULT: Record<string, string> = {
  ID: "YA", XD: "ZA", YD: "XA", ZD: "IA",
  IF: "YC", XF: "ZC", YF: "XC", ZF: "IC",
};

/**
 * What a VOP changes in the drawing of the plain graph state at its qubit,
 * for the Help table: H is a colour swap, S a loop, Z a sign flip and X a
 * neighbour sign flip. D and F VOPs start with a local complementation.
 */
export function describeVop(vop: string): string {
  const dec = DECORATIONS[vop];
  if (!dec) {
    const after = describeVop(LC_RESULT[vop]);
    return after === "none" ? "local complementation" : `local complementation, ${after}`;
  }
  const parts = [dec.hollow && "colour swap", dec.loop && "loop", dec.z && "sign flip", dec.x && "neighbour sign flip"];
  return parts.filter(Boolean).join(", ") || "none";
}

export interface StabilizerGraphNode {
  hollow: boolean;
  loop: boolean;
  negative: boolean;
}

export interface StabilizerGraph {
  nodes: StabilizerGraphNode[];
  edges: Edge[];
  /** Qubits where a local complementation was applied to reach this graph (empty if the graph is GraphSim's own). */
  rewrites: number[];
}

const drawable = (vop: string) => vop in DECORATIONS;

/**
 * An equivalent state whose VOPs all have a decoration. Each step applies a
 * local complementation (with compensating Cliffords, so the state is the
 * same) at a qubit whose VOP has none. That fixes the qubit but multiplies
 * its neighbors' VOPs by a phase gate, which can break them. So the fast
 * pass rewrites at the undrawable qubit itself, and if that does not finish,
 * a slower pass also tries its neighbors and keeps the best.
 */
function rewrite(state: ClusterState, maxEdges: number): { state: ClusterState; rewrites: number[] } {
  const s = state.copy();
  const rewrites: number[] = [];
  // Rewriting can make the graph much denser, and each local complementation
  // costs more as it does. Check the size now and then, and give up once the
  // drawing has more edges than the caller can use.
  const checkSize = () => {
    if (rewrites.length % 16 !== 0 || !Number.isFinite(maxEdges)) return;
    const m = s.adjacencyList.reduce((a, nbrs) => a + nbrs.length, 0) / 2;
    if (m > maxEdges) {
      s.dispose();
      throw new DrawingTooLargeError(m);
    }
  };
  const undrawable = (t: ClusterState) => t.vertexOperators.flatMap((v, i) => (drawable(v) ? [] : [i]));
  const limit = 2 * s.numNodes + 16;

  for (let step = 0; step < limit; step++) {
    const bad = undrawable(s);
    if (!bad.length) return { state: s, rewrites };
    for (const q of bad) {
      // An earlier rewrite in this sweep may already have fixed it.
      if (drawable(s.vertexOperators[q])) continue;
      s.localComplementationRewrite(q);
      rewrites.push(q);
      checkSize();
    }
  }

  for (let step = 0; step < limit; step++) {
    const bad = undrawable(s);
    if (!bad.length) return { state: s, rewrites };
    let best = bad[0];
    let bestCount = Infinity;
    for (const q of [bad[0], ...s.adjacencyList[bad[0]]]) {
      const t = s.copy();
      t.localComplementationRewrite(q);
      const count = undrawable(t).length;
      t.dispose();
      if (count < bestCount) {
        best = q;
        bestCount = count;
      }
    }
    s.localComplementationRewrite(best);
    rewrites.push(best);
    checkSize();
  }
  s.dispose();
  throw new Error("Could not find a stabilizer graph for this state");
}

/** Thrown by stabilizerGraph when the drawing passes `maxEdges` edges while it is rewritten. */
export class DrawingTooLargeError extends Error {
  constructor(readonly edges: number) {
    super(`the stabilizer graph grew past ${edges.toLocaleString("en-US")} edges while being rewritten`);
  }
}

/**
 * The stabilizer graph of a state, rewriting the graph where a VOP needs it.
 * With `maxEdges`, gives up (DrawingTooLargeError) once a rewrite has made
 * the graph denser than that, instead of finishing a drawing too large to use.
 */
export function stabilizerGraph(state: ClusterState, maxEdges = Infinity): StabilizerGraph {
  const needs = state.vertexOperators.some((v) => !drawable(v));
  const { state: s, rewrites } = needs ? rewrite(state, maxEdges) : { state, rewrites: [] };
  try {
    const vops = s.vertexOperators;
    const adj = s.adjacencyList;
    const nodes = vops.map((v) => {
      const dec = DECORATIONS[v];
      return { hollow: dec.hollow, loop: dec.loop, negative: dec.z };
    });
    vops.forEach((v, j) => {
      if (DECORATIONS[v].x) for (const k of adj[j]) nodes[k].negative = !nodes[k].negative;
    });
    return { nodes, edges: s.edges(), rewrites };
  } finally {
    if (s !== state) s.dispose();
  }
}

/**
 * The stabilizer generators read off a stabilizer graph, one per node: the
 * graph state's X_i Z_N(i), with the node's sign, then S on every loop
 * (X to Y) and H on every hollow node (X to Z, Y to -Y, Z to X). They
 * generate the state's stabilizer group, and are GraphSim's own generators
 * when the graph took no rewrites.
 */
export function graphStabilizers({ nodes, edges }: StabilizerGraph): string[] {
  const rows = nodes.map(() => new Array<string>(nodes.length).fill("I"));
  for (const [u, v] of edges) {
    rows[u][v] = nodes[v].hollow ? "X" : "Z";
    rows[v][u] = nodes[u].hollow ? "X" : "Z";
  }
  return nodes.map(({ hollow, loop, negative }, i) => {
    rows[i][i] = loop ? "Y" : hollow ? "Z" : "X";
    return (negative !== (hollow && loop) ? "-" : "+") + rows[i].join("");
  });
}
