// The State tab's table, which describes the state the way the graph is drawn:
// by vertex operators, as a stabilizer graph or as a ZX diagram. The columns
// follow GraphSim's vop_graph(), stabilizer_graph() and zx_graph() in Python.

import { graphStabilizers, type StabilizerGraph, type StabilizerGraphNode } from "../core/stabilizerGraph";

/** How the graph is drawn. "phases" is the stabilizer graph with phases in place of loops and signs. */
export type StateFormat = "vop" | "stabilizer" | "phases" | "zx";

export interface StateTable {
  /** The format shown: "vop" if the stabilizer graph asked for is missing. */
  format: StateFormat;
  headers: string[];
  /** One row per qubit, a cell per header. The first is the qubit, the last its stabilizer generator. */
  rows: string[][];
}

const PHASES = ["0", "π/2", "π", "3π/2"];
const phase = (node: StabilizerGraphNode) => PHASES[(node.negative ? 2 : 0) + (node.loop ? 1 : 0)];
const fill = (node: StabilizerGraphNode) => (node.hollow ? "hollow" : "solid");

/**
 * The table for `format`. `drawing` is the state's stabilizer graph, which
 * every format but "vop" describes: its neighbours and generators can differ
 * from the stored graph's, as drawing it can take local complementations.
 * Without `stabilizers` (a large state) that column is left empty. `limit`
 * is the number of rows wanted.
 */
export function stateTable(
  format: StateFormat,
  state: { vops: string[]; adjacency: number[][]; stabilizers: string[] | null },
  drawing: StabilizerGraph | null | undefined,
  limit = Infinity,
): StateTable {
  const list = (nbrs: number[]) => nbrs.join(", ");
  if (format === "vop" || !drawing) {
    return {
      format: "vop",
      headers: ["Qubit", "VOP", "Neighbors", "Stabilizer"],
      rows: state.vops.slice(0, limit).map((vop, i) => [String(i), vop, list(state.adjacency[i]), state.stabilizers?.[i] ?? ""]),
    };
  }
  const adjacency: number[][] = drawing.nodes.map(() => []);
  for (const [u, v] of drawing.edges) {
    adjacency[u].push(v);
    adjacency[v].push(u);
  }
  for (const nbrs of adjacency) nbrs.sort((a, b) => a - b);
  const stabilizers = state.stabilizers ? graphStabilizers(drawing) : [];
  const [headers, cells] = {
    stabilizer: [["Node"], (d: StabilizerGraphNode) => [[fill(d), d.negative && "minus", d.loop && "loop"].filter(Boolean).join(", ")]] as const,
    phases: [["Node", "Phase"], (d: StabilizerGraphNode) => [fill(d), phase(d)]] as const,
    zx: [["Spider", "Phase"], (d: StabilizerGraphNode) => [d.hollow ? "red X" : "green Z", phase(d)]] as const,
  }[format];
  return {
    format,
    headers: ["Qubit", ...headers, "Neighbors", "Stabilizer"],
    rows: drawing.nodes.slice(0, limit).map((node, i) => [String(i), ...cells(node), list(adjacency[i]), stabilizers[i] ?? ""]),
  };
}

/**
 * The table as CSV (RFC 4180, CRLF line ends). Neighbours are separated by
 * spaces and phases written with "pi", so the file is plain ASCII.
 */
export function csvTable(table: StateTable): string {
  const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const neighbors = table.headers.indexOf("Neighbors");
  const rows = table.rows.map((r) => r.map((v, k) => (k === neighbors ? v.replaceAll(",", "") : v.replace("π", "pi"))));
  return [table.headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
