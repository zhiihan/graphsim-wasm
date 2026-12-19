// Export a state as a ZX diagram, for PyZX (and ZXLive) and for TikZ.
//
// The diagram is the stabilizer graph (see stabilizerGraph.ts) read as ZX:
// each qubit is |+> (a Z spider), each edge a CZ (a Hadamard edge between
// two Z spiders), then the qubit's sign Z and loop S are the spider's phase
// (π and π/2), and a hollow node's H turns its spider into an X spider by the
// colour change rule. That rule also puts an H on each of the spider's other
// legs, which cancels the H of an edge to a Z spider. So an edge between two
// spiders of the same colour is a Hadamard edge, and an edge between a green
// and a red spider is a plain wire. Each spider has one output wire.
//
// The diagram is the state exactly, normalised, up to a global phase.

import type { Edge } from "./clusterState";
import type { StabilizerGraph } from "./stabilizerGraph";

export interface Point {
  x: number;
  y: number;
}

export interface ZXSpider {
  /** "Z" (green) or "X" (red). */
  kind: "Z" | "X";
  /** Phase in units of π/2: 0, 1, 2 or 3. */
  quarters: number;
  /** In diagram units (one unit is about the space between neighbouring nodes), y down. */
  pos: Point;
  /** Where its output wire ends. */
  output: Point;
}

export interface ZXDiagram {
  spiders: ZXSpider[];
  edges: { source: number; target: number; hadamard: boolean }[];
}

/** App pixels per diagram unit. */
const UNIT = 50;
/** Length of an output wire, in diagram units. */
const STUB = 0.6;

const round = (v: number) => Math.round(v * 100) / 100 || 0;

/**
 * The direction for a spider's output wire: the one of 16 that is furthest
 * from its edges, preferring to point away from the middle of the drawing.
 */
function outputDirection(p: Point, neighbours: Point[], centre: Point): Point {
  const angles = neighbours.map((q) => Math.atan2(q.y - p.y, q.x - p.x));
  const ox = p.x - centre.x;
  const oy = p.y - centre.y;
  const out = Math.hypot(ox, oy) > 1e-9 ? Math.atan2(oy, ox) : -Math.PI / 2;
  const gap = (a: number, b: number) => {
    const d = Math.abs(a - b) % (2 * Math.PI);
    return Math.min(d, 2 * Math.PI - d);
  };
  let best = out;
  let bestScore = -Infinity;
  for (let k = 0; k < 16; k++) {
    const a = (k * Math.PI) / 8;
    // Clearance from the nearest edge, in steps of 22.5°, then closeness to "outwards".
    const clear = angles.length ? Math.min(...angles.map((b) => gap(a, b))) : Math.PI;
    const score = Math.round(clear / (Math.PI / 8)) * 10 - gap(a, out);
    if (score > bestScore) {
      best = a;
      bestScore = score;
    }
  }
  return { x: Math.cos(best), y: Math.sin(best) };
}

/** The ZX diagram of a stabilizer graph drawn at `positions` (app pixels). */
export function zxDiagram(g: StabilizerGraph, positions: Point[]): ZXDiagram {
  const n = g.nodes.length;
  const pos = Array.from({ length: n }, (_, i) => ({ x: (positions[i]?.x ?? 0) / UNIT, y: (positions[i]?.y ?? 0) / UNIT }));
  const centre = n
    ? { x: pos.reduce((s, p) => s + p.x, 0) / n, y: pos.reduce((s, p) => s + p.y, 0) / n }
    : { x: 0, y: 0 };
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const [u, v] of g.edges) {
    adj[u].push(v);
    adj[v].push(u);
  }
  const spiders = g.nodes.map((node, i): ZXSpider => {
    const p = pos[i];
    const dir = outputDirection(
      p,
      adj[i].map((j) => pos[j]),
      centre,
    );
    return {
      kind: node.hollow ? "X" : "Z",
      quarters: (node.negative ? 2 : 0) + (node.loop ? 1 : 0),
      pos: { x: round(p.x), y: round(p.y) },
      output: { x: round(p.x + STUB * dir.x), y: round(p.y + STUB * dir.y) },
    };
  });
  const edges = g.edges.map(([u, v]: Edge) => ({
    source: u,
    target: v,
    hadamard: g.nodes[u].hollow === g.nodes[v].hollow,
  }));
  return { spiders, edges };
}

const PHASE_TEXT = ["0", "π/2", "π", "3π/2"];

/**
 * PyZX graph JSON (format version 2, PyZX 0.10.8 and later, and ZXLive's
 * .zxg files). Load with `pyzx.Graph.from_json(open(path).read())`. Spider i
 * is vertex i, and its output is vertex n + i, so `g.outputs()` lists the
 * qubits in order. PyZX's `pos` is [row, qubit], i.e. [x, y] with y down.
 */
export function toPyzxJSON(d: ZXDiagram): string {
  const n = d.spiders.length;
  const vertices = [
    ...d.spiders.map((s, i) => ({
      id: i,
      t: s.kind === "Z" ? 1 : 2,
      pos: [s.pos.x, s.pos.y],
      ...(s.quarters ? { phase: PHASE_TEXT[s.quarters] } : {}),
    })),
    ...d.spiders.map((s, i) => ({ id: n + i, t: 0, pos: [s.output.x, s.output.y] })),
  ];
  const edges = [
    ...d.edges.map((e) => [e.source, e.target, e.hadamard ? 2 : 1]),
    ...d.spiders.map((_, i) => [i, n + i, 1]),
  ];
  // Each Hadamard edge between two Z spiders carries a factor 1/√2 and each
  // spider's state |0> + |1> a norm of √2, so √2^(m - n) normalises the state
  // (colour changes don't change this).
  const json = {
    version: 2,
    backend: "simple",
    variable_types: {},
    scalar: { power2: d.edges.length - n, phase: "0" },
    inputs: [],
    outputs: d.spiders.map((_, i) => n + i),
    edata: {},
    vertices,
    edges,
  };
  return JSON.stringify(json) + "\n";
}

const TIKZ_PHASE = ["", "$\\frac{\\pi}{2}$", "$\\pi$", "$\\frac{3\\pi}{2}$"];
const num = (v: number) => v.toFixed(2);

/**
 * A standalone LaTeX file with the diagram as a TikZ picture. The picture
 * uses the node and edge style names of PyZX and TikZiT ("Z dot", "X phase
 * dot", "hadamard edge", ...), so it can be opened in TikZiT or pasted into a
 * paper that already defines them; the preamble defines them in the app's
 * ZX colours. TikZ's y axis points up, so y is negated.
 */
export function toTikz(d: ZXDiagram): string {
  const n = d.spiders.length;
  const style = (s: ZXSpider) => `${s.kind} ${s.quarters ? "phase " : ""}dot`;
  const nodes = [
    ...d.spiders.map((s, i) => `\t\t\\node [style=${style(s)}] (${i}) at (${num(s.pos.x)}, ${num(-s.pos.y)}) {${TIKZ_PHASE[s.quarters]}};`),
    ...d.spiders.map((s, i) => `\t\t\\node [style=none] (${n + i}) at (${num(s.output.x)}, ${num(-s.output.y)}) {};`),
  ];
  const edges = [
    ...d.edges.map((e) => `\t\t\\draw ${e.hadamard ? "[style=hadamard edge] " : ""}(${e.source}) to (${e.target});`),
    ...d.spiders.map((_, i) => `\t\t\\draw (${i}) to (${n + i});`),
  ];
  return [
    "% ZX diagram exported from graphsim-wasm: green Z spiders, red X spiders,",
    "% blue dashed Hadamard edges, and one output wire per qubit (in qubit order).",
    "% Compile as is, or copy the tikzpicture and the style definitions into a paper.",
    "\\documentclass[tikz]{standalone}",
    "\\usetikzlibrary{backgrounds}",
    "\\pgfdeclarelayer{edgelayer}",
    "\\pgfdeclarelayer{nodelayer}",
    "\\pgfsetlayers{background,edgelayer,nodelayer,main}",
    "\\definecolor{zx green}{HTML}{D8F8D8}",
    "\\definecolor{zx red}{HTML}{E8A5A5}",
    "\\definecolor{zx blue}{HTML}{0088FF}",
    "\\tikzset{",
    "\tnone/.style={inner sep=0pt, minimum size=0pt},",
    "\tZ dot/.style={circle, draw=black, fill=zx green, minimum size=3mm, inner sep=0pt},",
    "\tX dot/.style={circle, draw=black, fill=zx red, minimum size=3mm, inner sep=0pt},",
    "\tZ phase dot/.style={circle, draw=black, fill=zx green, minimum size=5mm, inner sep=1pt, font=\\scriptsize},",
    "\tX phase dot/.style={circle, draw=black, fill=zx red, minimum size=5mm, inner sep=1pt, font=\\scriptsize},",
    "\thadamard edge/.style={draw=zx blue, dashed, thick},",
    "}",
    "\\begin{document}",
    "\\begin{tikzpicture}",
    "\t\\begin{pgfonlayer}{nodelayer}",
    ...nodes,
    "\t\\end{pgfonlayer}",
    "\t\\begin{pgfonlayer}{edgelayer}",
    ...edges,
    "\t\\end{pgfonlayer}",
    "\\end{tikzpicture}",
    "\\end{document}",
    "",
  ].join("\n");
}
