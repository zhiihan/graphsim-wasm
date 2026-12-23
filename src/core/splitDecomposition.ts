// The split decomposition of a graph as plain data, from GraphSim's
// split_decomposition(): the unique tree of cliques, stars and prime graphs
// that the graph is glued together from along its splits.

import { graphsim } from "./graphsim";

/** Graphs with more qubits than this are not decomposed: the drawing would be unreadable. */
export const SPLIT_LIMIT = 300;

export interface SplitNode {
  kind: "single" | "clique" | "star" | "prime";
  /** Ascending. An entry below the number of qubits is a qubit, any other is a marker. */
  vertices: number[];
  /** The centre of a star, else null. */
  center: number | null;
  edges: [number, number][];
}

export interface SplitDecomposition {
  numQubits: number;
  /** Preorder from the node of each component's smallest qubit. */
  nodes: SplitNode[];
  /** The tree's edges: the two markers that stand for each other's side. */
  markerPairs: [number, number][];
  /** For each marker pair, the smaller side of its split. */
  splits: number[][];
  prime: boolean;
  distanceHereditary: boolean;
}

/** Decompose the graph with these edges on qubits 0..numQubits-1. */
export function splitDecomposition(numQubits: number, edges: [number, number][]): SplitDecomposition {
  const reg = new (graphsim().GraphRegister)(numQubits);
  try {
    for (const [a, b] of edges) reg.add_edge(a, b);
    const d = reg.split_decomposition()!;
    try {
      return {
        numQubits,
        nodes: d.nodes() as SplitNode[],
        markerPairs: d.marker_pairs() as [number, number][],
        splits: d.splits() as number[][],
        prime: d.is_prime(),
        distanceHereditary: d.is_distance_hereditary(),
      };
    } finally {
      d.delete();
    }
  } finally {
    reg.delete();
  }
}
