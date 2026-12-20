// Graph codes and local Clifford equivalence, read off a ClusterState with
// GraphSim's GraphCode and lc_operation (WebAssembly). Plain data out, so the
// worker can send it to the page.

import { ClusterState } from "./clusterState";

/**
 * The distance search tries every Pauli on up to w qubits, about C(n, w) 3^w
 * of them, so the Code tab searches only up to the largest w with at most
 * this many (a few hundred milliseconds in the browser).
 */
export const DISTANCE_BUDGET = 3e7;

/** The largest weight the distance search can try on n qubits within DISTANCE_BUDGET (at least 1). */
export function distanceLimit(n: number, budget = DISTANCE_BUDGET): number {
  let w = 1;
  let count = 3 * n; // C(n, 1) 3^1
  while (w < n) {
    const next = (count * (n - w) * 3) / (w + 1);
    if (next > budget) break;
    count = next;
    w++;
  }
  return Math.max(1, Math.min(w, n));
}

/** States with more qubits than this are not compared automatically in the LC tab (the test is O(n^4)). */
export const LC_AUTO_LIMIT = 300;

export type Pauli = "X" | "Y" | "Z";

export interface CodeInfo {
  /** The input vertex (the progenitor qubit). */
  input: number;
  n: number;
  k: number;
  /** The code qubits, in the column order of the Pauli strings below. */
  qubits: number[];
  /** n - k stabilizer generators in canonical form, as signed Pauli strings over `qubits`. */
  stabilizers: string[];
  logicalX: string[];
  logicalZ: string[];
  /** The code distance, or null when it is more than `distanceLimit`. */
  distance: number | null;
  distanceLimit: number;
  /** A logical operator of least weight, or null with the distance. */
  minWeightLogical: string | null;
}

/** The code of `state` with `input` as its input vertex. Throws the GraphCode constructor's error. */
export function codeInfo(state: ClusterState, input: number, maxWeight?: number): CodeInfo {
  if (!Number.isInteger(input) || input < 0 || input >= state.numNodes) throw new Error(`Qubit ${input} is not in the graph`);
  return state.withCode([input], (code) => {
    maxWeight ??= distanceLimit(code.n());
    const [logicalX, logicalZ] = code.canonical_logicals() as [string[], string[]];
    const distance = code.distance(maxWeight) as number | null;
    return {
      input,
      n: code.n(),
      k: code.k(),
      qubits: code.qubits() as number[],
      stabilizers: code.stabilizers() as string[],
      logicalX,
      logicalZ,
      distance,
      distanceLimit: maxWeight,
      minWeightLogical: distance === null ? null : (code.min_weight_logical(maxWeight) as string | null),
    };
  });
}

/** A circuit (Stim text) that encodes the input into the code, as GraphCode.encoder_circuit. */
export function encoderCircuit(state: ClusterState, input: number): string {
  return state.withCode([input], (code) => {
    const c = code.encoder_circuit()!;
    try {
      return c.str();
    } finally {
      c.delete();
    }
  });
}

/** The qubits a signed Pauli string over `qubits` acts on, with the Pauli on each. */
export function support(pauli: string, qubits: number[]): Map<number, Pauli> {
  const out = new Map<number, Pauli>();
  const body = pauli.replace(/^[+-]i?/, "");
  [...body].forEach((p, j) => {
    if (p === "X" || p === "Y" || p === "Z") out.set(qubits[j], p);
  });
  return out;
}

export interface LcComparison {
  /** Both states have the same number of qubits. */
  sameSize: boolean;
  equivalent: boolean;
  /**
   * When equivalent, the steps from the first state to the second: first a
   * local Clifford on each qubit (one VOP name per qubit, "IA" for none), so
   * the VOPs match the second state's; then local complementations at
   * `sequence`, which change only the edges (each is a local Clifford on the
   * qubit and its neighbours), so the graph matches too.
   */
  cliffords: string[] | null;
  sequence: number[] | null;
}

/**
 * The 24 vertex operators by name, and their products: products.get(`b|a`)
 * is b after a. Worked out once, on one-qubit states (a lone qubit's VOP is
 * just multiplied).
 */
let table: { names: string[]; products: Map<string, string> } | null = null;
function vopTable() {
  if (table) return table;
  const vopAfter = (ops: (string | number)[]) => {
    const s = ClusterState.fromGraph(1, []);
    try {
      for (const op of ops) s.applyVOP(0, op);
      return s.vertexOperators[0];
    } finally {
      s.dispose();
    }
  };
  const names = Array.from({ length: 24 }, (_, i) => vopAfter([i]));
  const products = new Map<string, string>();
  for (const x of names) for (const y of names) products.set(`${y}|${x}`, vopAfter([x, y]));
  table = { names, products };
  return table;
}

/** The vertex operator c with c after `from` equal to `to`. */
export function vopBetween(from: string, to: string): string {
  const { names, products } = vopTable();
  const c = names.find((n) => products.get(`${n}|${from}`) === to);
  if (!c) throw new Error(`No vertex operator takes ${from} to ${to}`);
  return c;
}

/** Whether `state` is LC-equivalent to `reference` (labels kept), and the steps from one to the other. */
export function lcCompare(state: ClusterState, reference: ClusterState): LcComparison {
  const sameSize = state.numNodes === reference.numNodes;
  const sequence = sameSize ? state.lcSequence(reference) : null;
  if (!sequence) return { sameSize, equivalent: false, cliffords: null, sequence: null };
  const want = reference.vertexOperators;
  const cliffords = state.vertexOperators.map((v, q) => vopBetween(v, want[q]));
  return { sameSize, equivalent: true, cliffords, sequence };
}
