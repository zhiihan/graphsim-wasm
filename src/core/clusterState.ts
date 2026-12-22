// TypeScript port of clustersim.simulator.ClusterState.
//
// A graph state with local Clifford vertex operators (VOPs), simulated by
// GraphSim compiled to WebAssembly. Qubits are numbered 0..n-1.

import { graphsim, track, untrack, type GraphCode, type GraphRegister } from "./graphsim";
import {
  DEFAULT_FAILURE,
  fusionParities,
  parseFusion,
  type FailureParity,
  type Fusion,
  type FusionForce,
  type FusionMode,
  type FusionResult,
  type FusionType,
} from "./fusion";
import { formatOp, parseOps } from "./parser";

export type Basis = "X" | "Y" | "Z";
/** -1 = random outcome, 0 or 1 = forced outcome (ignored if the outcome is determined). */
export type Force = -1 | 0 | 1;
export type Edge = [number, number];

/** Upper bound for states built from user input, so a typo can't freeze the tab. */
export const MAX_QUBITS = 5000;

const FUSION_FORCES: Record<FusionForce, [Force, Force]> = {
  0: [0, 0],
  1: [0, 1],
  2: [1, 0],
  3: [1, 1],
  [-1]: [-1, -1],
};

/** Gates, in order, that take the first Pauli to +X and the second to +Z. */
const TO_XZ: Record<string, readonly ("H" | "S_DAG" | "SQRT_X" | "SQRT_X_DAG")[]> = {
  XZ: [],
  ZX: ["H"],
  YZ: ["S_DAG"],
  XY: ["SQRT_X"],
  ZY: ["H", "SQRT_X_DAG"],
  YX: ["S_DAG", "SQRT_X_DAG"],
};

export interface NodeLinkJSON {
  directed: boolean;
  multigraph: boolean;
  attrs: unknown;
  nodes: { id: number; data: { id?: string; vop?: string } | null }[];
  links: { source: number; target: number; id?: number; data?: unknown }[];
}

export class ClusterState {
  private reg: GraphRegister;

  /** A state of `numNodes` qubits, each in |0> with no edges. */
  constructor(numNodes = 0) {
    this.reg = track(this, new (graphsim().GraphRegister)(numNodes));
  }

  private static wrap(reg: GraphRegister): ClusterState {
    const s = Object.create(ClusterState.prototype) as ClusterState;
    s.reg = track(s, reg);
    return s;
  }

  /** Take ownership of a register returned by GraphSim (e.g. a circuit shot's final state). */
  static fromRegister(reg: GraphRegister): ClusterState {
    return ClusterState.wrap(reg);
  }

  private replace(reg: GraphRegister): void {
    untrack(this.reg);
    this.reg = track(this, reg);
  }

  /** Free the WebAssembly memory now instead of waiting for garbage collection. */
  dispose(): void {
    untrack(this.reg);
  }

  // ---------------------------------------------------------------- queries

  get numNodes(): number {
    return this.reg.num_qubits();
  }

  get stabilizers(): string[] {
    return this.reg.stabilizer_list() as string[];
  }

  get vertexOperators(): string[] {
    return this.reg.vop_list() as string[];
  }

  /** Sorted neighbor list of every qubit. */
  get adjacencyList(): number[][] {
    return this.reg.adjacency_list() as number[][];
  }

  edges(): Edge[] {
    const out: Edge[] = [];
    this.adjacencyList.forEach((nbrs, u) => {
      for (const v of nbrs) if (u < v) out.push([u, v]);
    });
    return out;
  }

  /** Same graph and same vertex operators (not just the same quantum state). */
  equals(other: unknown): boolean {
    return (
      other instanceof ClusterState &&
      JSON.stringify(this.vertexOperators) === JSON.stringify(other.vertexOperators) &&
      JSON.stringify(this.adjacencyList) === JSON.stringify(other.adjacencyList)
    );
  }

  copy(): ClusterState {
    return ClusterState.wrap(this.reg.copy()!);
  }

  toString(): string {
    return this.stabilizers.join("\n");
  }

  // ------------------------------------------------------------ single qubit

  measure(qubit: number, force: Force = -1, basis: Basis = "Z"): number {
    return this.reg.measure(qubit, force, basis);
  }
  MX(qubit: number, force: Force = -1) {
    return this.measure(qubit, force, "X");
  }
  MY(qubit: number, force: Force = -1) {
    return this.measure(qubit, force, "Y");
  }
  MZ(qubit: number, force: Force = -1) {
    return this.measure(qubit, force, "Z");
  }

  I(q: number) {
    this.reg.I(q);
  }
  X(q: number) {
    this.reg.X(q);
  }
  Y(q: number) {
    // Same gate sequence as the Python version, so VOPs match exactly.
    this.reg.S(q);
    this.reg.S(q);
    this.reg.H(q);
    this.reg.S(q);
    this.reg.S(q);
    this.reg.H(q);
  }
  Z(q: number) {
    this.reg.Z(q);
  }
  H(q: number) {
    this.reg.H(q);
  }
  S(q: number) {
    this.reg.S(q);
  }
  SH(q: number) {
    this.reg.H(q);
    this.reg.S(q);
  }
  S_DAG(q: number) {
    this.reg.S(q);
    this.reg.S(q);
    this.reg.S(q);
  }
  // Square roots of X and Y, with √P = exp(-iπ/4 P) up to a global phase, as
  // in Stim. Gates are applied in the order written: √X = HSH, √Y = HZ.
  SQRT_X(q: number) {
    this.reg.H(q);
    this.reg.S(q);
    this.reg.H(q);
  }
  SQRT_X_DAG(q: number) {
    this.reg.S(q);
    this.reg.H(q);
    this.reg.S(q);
  }
  SQRT_Y(q: number) {
    this.reg.S(q);
    this.reg.S(q);
    this.reg.H(q);
  }
  SQRT_Y_DAG(q: number) {
    this.reg.H(q);
    this.reg.S(q);
    this.reg.S(q);
  }

  /** Multiply a vertex operator onto a qubit: an index 0..23 or a name like "YC". */
  applyVOP(qubit: number, vop: number | string): void {
    if (typeof vop === "number") this.reg.VOP_index(qubit, vop);
    else this.reg.VOP(qubit, vop);
  }

  /**
   * Local Cliffords that turn this state into `other`, one VOP name per qubit
   * (apply each with applyVOP), or null when there are none or the sizes
   * differ. Qubit labels are kept: no graph isomorphism is searched for.
   */
  lcOperation(other: ClusterState): string[] | null {
    return (this.reg.lc_operation(other.reg) as string[] | null) ?? null;
  }

  /**
   * Vertices of local complementations that turn this graph into `other`'s
   * (VOPs ignored), or null when the graphs are not LC-equivalent. At most
   * 2n steps, from Bouchet's solution.
   */
  lcSequence(other: ClusterState): number[] | null {
    return (this.reg.lc_sequence(other.reg) as number[] | null) ?? null;
  }

  /**
   * Run `f` on the GraphCode of this state with the given input vertices
   * (graphsim.GraphCode), and free the code afterwards. Throws the
   * constructor's error when the inputs are not maximally entangled with
   * the other qubits.
   */
  withCode<T>(inputs: number[], f: (code: GraphCode) => T): T {
    const code = this.newCode(inputs);
    try {
      return f(code);
    } finally {
      code.delete();
    }
  }

  /** A new GraphCode of this state with the given inputs, for the caller to delete(). */
  newCode(inputs: number[]): GraphCode {
    return new (graphsim().GraphCode)(this.reg, inputs);
  }

  /** Local complementation: changes the state. */
  localComplementation(qubit: number): void {
    this.reg.local_complement(qubit);
  }

  /** Local complementation compensated by local Cliffords: same state, new graph. */
  localComplementationRewrite(qubit: number): void {
    this.reg.lc_rewrite(qubit);
  }

  // ------------------------------------------------------- canonical forms

  /**
   * Rewrite into reduced form (Hsieh, Lim and Wang, arXiv:2109.10210,
   * Definition III.1): every VOP is one of IA, ZA, YB, XB, YC, XC, and no edge
   * joins two qubits with an H (YC or XC). Same state, new graph and VOPs.
   */
  toReducedForm(): void {
    this.replace(this.reg.reduced_form()!);
  }

  /**
   * Rewrite into canonical form (Definition III.2): reduced, and every
   * neighbor of a qubit with an H has a higher index. Unique for each state.
   */
  toCanonicalForm(): void {
    this.replace(this.reg.canonical_form()!);
  }

  get isReduced(): boolean {
    return this.reg.is_reduced();
  }

  get isCanonical(): boolean {
    return this.reg.is_canonical();
  }

  // -------------------------------------------------------------- two qubit

  CX(control: number, target: number) {
    this.reg.CX(control, target);
  }
  CZ(control: number, target: number) {
    this.reg.CZ(control, target);
  }

  /**
   * Fusion of two qubits (see fusion.ts), which measures them both. Success
   * measures the parities in the type's name; failure measures each qubit in
   * the bases of the parity picked by `failure`; loss measures nothing
   * that can be read and cuts both qubits out of the graph. The Z noise that
   * leaves on their neighbours is up to the caller (Session logs it as gates,
   * so replaying the log repeats it). Returns what happened.
   */
  fusionGate(
    q1: number,
    q2: number,
    type: FusionType = "XXZZ",
    mode: FusionMode = "success",
    force: FusionForce = 0,
    failure: FailureParity = DEFAULT_FAILURE,
  ): Fusion {
    const pair = FUSION_FORCES[force];
    if (!pair) throw new Error(`Invalid fusion force ${force}`);
    if (q1 === q2) throw new Error("A fusion needs two different qubits");
    const [f1, f2] = pair;
    const parities = fusionParities(type);
    const result: FusionResult = mode === "random" ? (Math.random() < 0.5 ? "success" : "failure") : mode;

    if (result === "loss") {
      const adj = this.adjacencyList;
      for (const q of [q1, q2]) for (const v of adj[q]) this.removeEdge(q, v);
      return { type, result, failure, outcomes: null };
    }
    if (result === "failure") {
      const [b1, b2] = parities[failure] as unknown as [Basis, Basis];
      return { type, result, failure, outcomes: [this.measure(q1, f1, b1), this.measure(q2, f2, b2)] };
    }
    // CZ and then X measurements read X1 Z2 and Z1 X2, so rotate the first
    // parity to XZ and the second to ZX.
    const [[p1, p2], [q1Basis, q2Basis]] = parities;
    for (const gate of TO_XZ[`${p1}${q1Basis}`]) this[gate](q1);
    for (const gate of TO_XZ[`${q2Basis}${p2}`]) this[gate](q2);
    this.CZ(q1, q2);
    return { type, result, failure, outcomes: [this.MX(q1, f1), this.MX(q2, f2)] };
  }

  // ------------------------------------------------------------ graph edits

  addEdge(a: number, b: number) {
    this.reg.add_edge(a, b);
  }
  removeEdge(a: number, b: number) {
    this.reg.del_edge(a, b);
  }
  toggleEdge(a: number, b: number) {
    this.reg.toggle_edge(a, b);
  }

  /** Append a qubit. The default VOP "IA" gives |+>; "YC" gives |0>. Returns its index. */
  addNode(vop: string = "IA"): number {
    const idx = this.numNodes;
    this.H(idx);
    this.applyVOP(idx, vop);
    return idx;
  }

  /** Remove qubits (and their edges). Remaining qubits are renumbered in order. */
  removeNode(qubits: number | number[]): void {
    const drop = new Set(Array.isArray(qubits) ? qubits : [qubits]);
    const keep = [...Array(this.numNodes).keys()].filter((q) => !drop.has(q));
    this.replace(this.subgraph(keep).detach());
  }

  /** A new state holding only `targets` (renumbered 0..k-1) and the edges among them. */
  subgraph(targets?: number[]): ClusterState {
    const n = this.numNodes;
    const keep = targets ?? [...Array(n).keys()];
    const index = new Map<number, number>();
    keep.forEach((q, i) => {
      if (q < 0 || q >= n) throw new Error(`Qubit ${q} out of range`);
      index.set(q, i);
    });
    const vops = this.vertexOperators;
    const edges: Edge[] = [];
    for (const [u, v] of this.edges()) {
      if (index.has(u) && index.has(v)) edges.push([index.get(u)!, index.get(v)!]);
    }
    return ClusterState.fromGraph(
      keep.length,
      edges,
      keep.map((q) => vops[q]),
    );
  }

  /** Append a copy of `targets` (default: every qubit) as new qubits. */
  duplicate(targets?: number[]): ClusterState {
    return this.concat(this.subgraph(targets));
  }

  /** Both states side by side; `other`'s qubits come after this one's. */
  concat(other: ClusterState): ClusterState {
    return ClusterState.wrap(this.reg.merge(other.reg)!);
  }

  // ------------------------------------------------------------ construction

  /** Graph state on `numNodes` qubits with the given edges, then optional VOPs. */
  static fromGraph(numNodes: number, edges: Iterable<Edge>, vops?: (string | null | undefined)[]): ClusterState {
    if (numNodes > MAX_QUBITS) throw new Error(`At most ${MAX_QUBITS} qubits are supported`);
    const s = new ClusterState(numNodes);
    for (let i = 0; i < numNodes; i++) s.H(i);
    // All VOPs are the identity here, so CZ reduces to adding an edge.
    for (const [u, v] of edges) s.toggleEdge(u, v);
    vops?.forEach((vop, i) => {
      if (vop) s.applyVOP(i, vop);
    });
    return s;
  }

  static randomGraph(numNodes: number, p = 0.5, localCliffords = false): ClusterState {
    const edges: Edge[] = [];
    for (let u = 0; u < numNodes; u++)
      for (let v = u + 1; v < numNodes; v++) if (Math.random() < p) edges.push([u, v]);
    const s = ClusterState.fromGraph(numNodes, edges);
    if (localCliffords) for (let i = 0; i < numNodes; i++) s.applyVOP(i, Math.floor(Math.random() * 24));
    return s;
  }

  /**
   * Build a state by running a script in the text format (see parser.ts).
   * Returns the state and the normalised script.
   */
  static fromStringWithLog(text: string): { state: ClusterState; log: string } {
    const s = new ClusterState();
    const log: string[] = [];
    const pairs = (name: string, qs: number[]): Edge[] => {
      if (qs.length % 2 !== 0) throw new Error(`${name} requires an even number of qubits.`);
      const out: Edge[] = [];
      for (let i = 0; i < qs.length; i += 2) out.push([qs[i], qs[i + 1]]);
      return out;
    };
    const force = (arg: string | null): Force => {
      if (arg === null) return -1;
      const f = Number(arg);
      if (f !== -1 && f !== 0 && f !== 1) throw new Error(`Invalid measurement outcome [${arg}]`);
      return f;
    };

    for (const op of parseOps(text)) {
      const { name, qubits, arg } = op;
      log.push(formatOp(op));
      if (Math.max(-1, ...qubits) >= MAX_QUBITS) throw new Error(`At most ${MAX_QUBITS} qubits are supported`);

      switch (name) {
        case "ADD_NODE":
          for (const _ of qubits) s.addNode(arg ?? "IA");
          break;
        case "REMOVE_NODE":
          s.removeNode(qubits);
          break;
        case "H":
        case "X":
        case "Y":
        case "Z":
        case "S":
        case "S_DAG":
        case "SQRT_X":
        case "SQRT_X_DAG":
        case "SQRT_Y":
        case "SQRT_Y_DAG":
          for (const q of qubits) s[name](q);
          break;
        case "MX":
        case "MY":
        case "MZ":
          for (const q of qubits) s[name](q, force(arg));
          break;
        case "VOP":
          // VOP[YC] 3: multiply a vertex operator onto each qubit (Anders' names).
          if (!arg || !/^[IXYZ][A-F]$/.test(arg)) throw new Error(`VOP needs a name such as VOP[YC], not [${arg ?? ""}]`);
          for (const q of qubits) s.applyVOP(q, arg);
          break;
        case "LC":
          for (const q of qubits) s.localComplementation(q);
          break;
        case "LCR":
          for (const q of qubits) s.localComplementationRewrite(q);
          break;
        case "REDUCED_FORM":
          s.toReducedForm();
          break;
        case "CANONICAL_FORM":
          s.toCanonicalForm();
          break;
        case "CZ":
        case "CX":
          for (const [a, b] of pairs(name, qubits)) s[name](a, b);
          break;
        case "ADD_EDGE":
        case "REMOVE_EDGE":
        case "TOGGLE_EDGE": {
          const method = name === "ADD_EDGE" ? "addEdge" : name === "REMOVE_EDGE" ? "removeEdge" : "toggleEdge";
          for (let i = 0; i < qubits.length; i++)
            for (let j = i + 1; j < qubits.length; j++) s[method](qubits[i], qubits[j]);
          break;
        }
        case "FUSION_GATE": {
          // Consecutive pairs, matching how the app applies fusions to a selection.
          const f = parseFusion(arg);
          const force = f.outcomes ? ((2 * f.outcomes[0] + f.outcomes[1]) as FusionForce) : -1;
          for (const [a, b] of pairs(name, qubits)) s.fusionGate(a, b, f.type, f.result, force, f.failure);
          break;
        }
        case "DUPLICATE": {
          if (s.numNodes + qubits.length > MAX_QUBITS) throw new Error(`At most ${MAX_QUBITS} qubits are supported`);
          s.replace(s.duplicate(qubits).detach());
          break;
        }
        default:
          throw new Error(`Unknown operation: ${name}`);
      }
    }
    return { state: s, log: log.join("\n") };
  }

  static fromString(text: string): ClusterState {
    return ClusterState.fromStringWithLog(text).state;
  }

  /** Hand over the register to another owner; this wrapper must not be used afterwards. */
  private detach(): GraphRegister {
    const reg = this.reg.copy()!;
    this.dispose();
    return reg;
  }

  // ----------------------------------------------------------- import/export

  /** Same node-link JSON as the Python version (rustworkx.node_link_json). */
  toJSON(): NodeLinkJSON {
    const vops = this.vertexOperators;
    return {
      directed: false,
      multigraph: false,
      attrs: null,
      nodes: vops.map((vop, i) => ({ id: i, data: { id: String(i), vop } })),
      links: this.edges().map(([source, target], id) => ({ source, target, id, data: null })),
    };
  }

  /**
   * Load node-link JSON (as written by toJSON or the Python app) or
   * Cytoscape JSON ({elements: {nodes, edges}} or a flat elements array).
   */
  static fromJSON(input: string | object): ClusterState {
    const data: any = typeof input === "string" ? JSON.parse(input) : input;

    if (Array.isArray(data?.nodes) && Array.isArray(data?.links)) {
      const index = new Map<number, number>();
      data.nodes.forEach((n: any, i: number) => index.set(Number(n.id), i));
      const edges = data.links.map((l: any): Edge => [index.get(Number(l.source))!, index.get(Number(l.target))!]);
      return ClusterState.fromGraph(
        data.nodes.length,
        edges,
        data.nodes.map((n: any) => n.data?.vop),
      );
    }

    const elements: any[] | null = Array.isArray(data)
      ? data
      : data?.elements
        ? [...(data.elements.nodes ?? []), ...(data.elements.edges ?? [])]
        : null;
    if (elements) {
      const nodes = elements.filter((e) => e?.data && e.data.source === undefined);
      const index = new Map<string, number>();
      nodes.forEach((n, i) => index.set(String(n.data.id), i));
      const edges = elements
        .filter((e) => e?.data?.source !== undefined)
        .map((e): Edge => {
          const u = index.get(String(e.data.source));
          const v = index.get(String(e.data.target));
          if (u === undefined || v === undefined) throw new Error("Edge refers to an unknown node");
          return [u, v];
        });
      return ClusterState.fromGraph(
        nodes.length,
        edges,
        nodes.map((n) => n.data.vop),
      );
    }
    throw new Error("Unrecognised JSON: expected node-link or Cytoscape format");
  }
}
