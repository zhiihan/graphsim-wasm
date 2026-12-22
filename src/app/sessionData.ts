// Plain data shared by the editing session (which runs in a Web Worker, see
// session.worker.ts) and the page: operation and result types, and exports
// that only need the VOPs, edges, positions, styles and groups. Nothing here
// touches the WebAssembly simulator, so the page can use it directly.

import type { Basis, Force, NodeLinkJSON } from "../core/clusterState";
import type { FailureParity, FusionForce, FusionMode, FusionType } from "../core/fusion";
import { cloneGroups, type QubitGroup } from "./qubitGroups";
import { cloneStyles, sameStyles, starterStyles, type QubitStyle } from "./qubitStyles";

export interface Position {
  x: number;
  y: number;
}

export type Operation =
  | { kind: "measure"; basis: Basis; force: Force }
  | { kind: "fusion"; type: FusionType; mode: FusionMode; force: FusionForce; failure?: FailureParity }
  /** `drawn`: for LCR, rewrite the stabilizer graph as drawn (see drawnRewrite). */
  | { kind: "single"; gate: SingleGate; drawn?: boolean }
  /**
   * Pivot rewrite on an edge: local complementation rewrites at its ends a, b,
   * then a again. Same state, new graph. `drawn`: on the stabilizer graph as drawn.
   */
  | { kind: "pivot"; drawn?: boolean }
  | { kind: "pair"; gate: "CX" | "CZ" }
  /**
   * `drawn`: act on the stabilizer graph as drawn (keeping every node's loop,
   * sign and colour) rather than on GraphSim's stored graph under the VOPs.
   */
  | { kind: "edges"; action: "add" | "remove" | "toggle"; drawn?: boolean }
  | { kind: "addNode"; drawn?: boolean }
  | { kind: "removeNodes" }
  | { kind: "duplicate" }
  /** Rewrite the whole graph into reduced or canonical form; the state is unchanged. */
  | { kind: "transform"; form: "reduced" | "canonical" };

/**
 * What a lost fusion did to a qubit: "lost" for the fused pair, and for their
 * neighbours, which carry Z noise, "flipped" if the noise put a Z on the qubit
 * and "noisy" if it did not. Drawn on the graph; the state has the noise in it
 * already.
 */
export const QUBIT_MARKS = ["lost", "noisy", "flipped"] as const;
export type QubitMark = (typeof QUBIT_MARKS)[number];

export interface Result {
  ok: boolean;
  message: string;
}


export const SINGLE_GATES = ["X", "Y", "Z", "H", "S", "S_DAG", "SQRT_X", "SQRT_X_DAG", "SQRT_Y", "SQRT_Y_DAG", "LC", "LCR"] as const;
export type SingleGate = (typeof SINGLE_GATES)[number];


/** Edges u < v from a sorted adjacency list. */
export function edgesOf(adjacency: number[][]): [number, number][] {
  const out: [number, number][] = [];
  adjacency.forEach((nbrs, u) => {
    for (const v of nbrs) if (u < v) out.push([u, v]);
  });
  return out;
}

/** What sessionJSON needs: the state as VOPs and edges, and the drawing's extras. */
export interface DrawingData {
  vops: string[];
  edges: [number, number][];
  positions: Position[];
  styles: QubitStyle[];
  styleOf: (string | null)[];
  labelOf: (string | null)[];
  markOf: (QubitMark | null)[];
  groups: QubitGroup[];
  groupOf: (string | null)[];
}

/**
 * Node-link JSON (readable by the Python app) with positions added to each
 * node. Styles, labels, marks and groups are written only once used: each
 * node's style id, label, mark and group id go in its data, the style and group
 * definitions in the graph attrs.
 */
export function sessionJSON(d: DrawingData): NodeLinkJSON {
  const json: NodeLinkJSON = {
    directed: false,
    multigraph: false,
    attrs: null,
    nodes: d.vops.map((vop, i) => ({ id: i, data: { id: String(i), vop } })),
    links: d.edges.map(([source, target], id) => ({ source, target, id, data: null })),
  };
  json.nodes.forEach((n, i) => {
    const data = n.data as Record<string, unknown>;
    data.position = d.positions[i];
    if (d.styleOf[i] != null) data.style = d.styleOf[i];
    if (d.labelOf[i] != null) data.label = d.labelOf[i];
    if (d.markOf[i] != null) data.mark = d.markOf[i];
    if (d.groupOf[i] != null) data.group = d.groupOf[i];
  });
  const attrs: { styles?: QubitStyle[]; groups?: QubitGroup[] } = {};
  const used = d.styleOf.some((s) => s != null) || d.labelOf.some((l) => l != null);
  if (used || !sameStyles(d.styles, starterStyles())) attrs.styles = cloneStyles(d.styles);
  if (d.groups.length) attrs.groups = cloneGroups(d.groups);
  if (Object.keys(attrs).length) json.attrs = attrs;
  return json;
}

/**
 * The State tab's table as CSV (RFC 4180, CRLF line ends): one row per
 * qubit with its VOP, neighbours and stabilizer generator. Unlike the tab,
 * every qubit is written.
 */
export function csvTable(vops: string[], adjacency: number[][], stabilizers: string[]): string {
  const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = [["Qubit", "VOP", "Neighbors", "Stabilizer"]];
  vops.forEach((vop, i) => rows.push([String(i), vop, adjacency[i].join(" "), stabilizers[i] ?? ""]));
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/**
 * A Python script that builds the state with the `graphsim` package
 * (`pip install graphstatesim`) and prints its VOPs, adjacency list and
 * stabilizers. It rebuilds the state itself, not the move log: every qubit
 * is put in |+>, the edges are added, then each VOP is applied, so
 * `vop_list()` and `adjacency_list()` match this app exactly. With a code
 * input set (the Code tab), it also builds the graph code and prints it.
 */
export function pythonScript(
  vopList: string[],
  edgeList: [number, number][],
  codeInput: number | null = null,
  codeQubits: number[] | null = null,
): string {
  const n = vopList.length;
  const wrap = (items: string[], open: string, close: string) => {
    if (!items.length) return open + close;
    const lines: string[] = [];
    let line = "";
    for (const item of items) {
      if (line && line.length + item.length + 2 > 76) {
        lines.push(line + ",");
        line = item;
      } else line = line ? `${line}, ${item}` : item;
    }
    lines.push(line + ",");
    return `${open}\n${lines.map((l) => "    " + l).join("\n")}\n${close}`;
  };
  const edges = wrap(
    edgeList.map(([u, v]) => `(${u}, ${v})`),
    "[",
    "]",
  );
  const vops = wrap(
    vopList.flatMap((vop, q) => (vop === "IA" ? [] : [`${q}: "${vop}"`])),
    "{",
    "}",
  );
  return [
    "# Graph state exported from graphsim-wasm.",
    "# Needs the graphsim Python package: pip install graphstatesim",
    "import graphsim",
    "",
    `gr = graphsim.GraphRegister(${n})`,
    "",
    "# Put every qubit in |+> (vertex operator IA), then add the edges.",
    `for q in range(${n}):`,
    "    gr.H(q)",
    `edges = ${edges}`,
    "for u, v in edges:",
    "    gr.add_edge(u, v)",
    "",
    "# Vertex operators that are not the identity (IA).",
    `vops = ${vops}`,
    "for q, vop in vops.items():",
    "    gr.VOP(q, graphsim.LocCliffOp(vop))",
    "",
    'print("VOPs:", gr.vop_list())',
    'print("Adjacency list:", [sorted(nbrs) for nbrs in gr.adjacency_list()])',
    'print("Stabilizers:")',
    "for row in gr.stabilizer_list():",
    "    print(row)",
    "",
    ...(codeInput === null || !codeQubits
      ? []
      : [
          "# The graph code: the graph that the code group's qubits induce, renumbered",
          `# 0..${codeQubits.length - 1}, with qubit ${codeInput} as its input (the progenitor qubit).`,
          `code_qubits = [${codeQubits.join(", ")}]`,
          "idx = {q: i for i, q in enumerate(code_qubits)}",
          "code_gr = graphsim.GraphRegister(len(code_qubits))",
          "for i in range(len(code_qubits)):",
          "    code_gr.H(i)",
          "for u, v in edges:",
          "    if u in idx and v in idx:",
          "        code_gr.add_edge(idx[u], idx[v])",
          "for q, vop in vops.items():",
          "    if q in idx:",
          "        code_gr.VOP(idx[q], graphsim.LocCliffOp(vop))",
          `code = graphsim.GraphCode(code_gr, [idx[${codeInput}]])`,
          'print("n, k, d:", code.n, code.k, code.distance())',
          'print("Stabilizers:", code.stabilizers())',
          'print("Logical X, Z:", code.logical_x(), code.logical_z())',
          "",
        ]),
  ].join("\n");
}
