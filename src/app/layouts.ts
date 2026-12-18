// Graph layouts in graph units, sized to the background grid: neighbouring
// qubits sit one major grid cell (SPACING units) apart. They work from the
// adjacency list alone, so they are deterministic and testable without a DOM.

import type { Position } from "./session";

/** One major grid cell: 4 minor lines of 20 units. */
export const SPACING = 80;

export type LayoutName = "force" | "circle" | "grid" | "tree" | "rings";

export const LAYOUT_NAMES: LayoutName[] = ["force", "circle", "grid", "tree", "rings"];

/** Positions for every qubit, centred on the origin. */
export function layout(name: LayoutName, adj: number[][]): Position[] {
  const n = adj.length;
  if (n === 0) return [];
  let pos: Position[];
  if (name === "circle") pos = circle(n);
  else if (name === "grid") pos = grid(n);
  else {
    const one = name === "tree" ? tree : name === "rings" ? rings : force;
    pos = pack(components(adj).map((c) => ({ nodes: c, pos: one(c, adj) })), n);
  }
  return centre(pos);
}

/** All qubits on one circle, neighbours on it one cell apart. */
function circle(n: number): Position[] {
  if (n === 1) return [{ x: 0, y: 0 }];
  const r = Math.max(SPACING / 2, (n * SPACING) / (2 * Math.PI));
  return Array.from({ length: n }, (_, i) => polar(r, (2 * Math.PI * i) / n - Math.PI / 2));
}

/** Qubits in index order, row by row, in a near-square block. */
function grid(n: number): Position[] {
  const cols = Math.ceil(Math.sqrt(n));
  return Array.from({ length: n }, (_, i) => ({ x: (i % cols) * SPACING, y: Math.floor(i / cols) * SPACING }));
}

/** Connected components, each sorted, in order of their smallest qubit. */
export function components(adj: number[][]): number[][] {
  const seen = new Array(adj.length).fill(false);
  const out: number[][] = [];
  for (let s = 0; s < adj.length; s++) {
    if (seen[s]) continue;
    seen[s] = true;
    const comp = [s];
    for (let k = 0; k < comp.length; k++)
      for (const v of adj[comp[k]])
        if (!seen[v]) {
          seen[v] = true;
          comp.push(v);
        }
    out.push(comp.sort((a, b) => a - b));
  }
  return out;
}

/** Hop distances from `s` (Infinity where unreachable). */
function bfs(s: number, adj: number[][]): number[] {
  const d = new Array(adj.length).fill(Infinity);
  d[s] = 0;
  const queue = [s];
  for (let k = 0; k < queue.length; k++)
    for (const v of adj[queue[k]])
      if (d[v] === Infinity) {
        d[v] = d[queue[k]] + 1;
        queue.push(v);
      }
  return d;
}

/** The component's centre: the qubit closest to all others (least eccentricity, then most neighbours). */
function centreOf(nodes: number[], adj: number[][]): number {
  let best = nodes[0];
  let bestEcc = Infinity;
  for (const u of nodes) {
    const d = bfs(u, adj);
    const ecc = Math.max(...nodes.map((v) => d[v]));
    if (ecc < bestEcc || (ecc === bestEcc && adj[u].length > adj[best].length)) {
      best = u;
      bestEcc = ecc;
    }
  }
  return best;
}

/** Breadth-first spanning tree from the centre: parent of each reached qubit, children in index order. */
function spanningTree(root: number, adj: number[][]) {
  const children = new Map<number, number[]>([[root, []]]);
  const order = [root];
  for (let k = 0; k < order.length; k++) {
    const u = order[k];
    for (const v of [...adj[u]].sort((a, b) => a - b))
      if (!children.has(v)) {
        children.set(v, []);
        children.get(u)!.push(v);
        order.push(v);
      }
  }
  return { children, order };
}

/**
 * Tree: the centre on top, each further row one hop further away, one cell
 * between rows and between neighbouring leaves; a parent sits above the
 * middle of its children.
 */
function tree(nodes: number[], adj: number[][]): Position[] {
  const { children } = spanningTree(centreOf(nodes, adj), adj);
  const at = new Map<number, Position>();
  let nextLeaf = 0;
  const place = (u: number, depth: number): number => {
    const kids = children.get(u)!;
    let x: number;
    if (kids.length === 0) x = nextLeaf++ * SPACING;
    else {
      const xs = kids.map((k) => place(k, depth + 1));
      x = (xs[0] + xs[xs.length - 1]) / 2;
    }
    at.set(u, { x, y: depth * SPACING });
    return x;
  };
  place(centreOf(nodes, adj), 0);
  return nodes.map((u) => at.get(u)!);
}

/**
 * Rings: the centre in the middle and every qubit k hops from it on the k-th
 * ring. Each qubit gets a slice of the circle in proportion to the leaves
 * below it in a breadth-first tree, and sits in the middle of its slice, so
 * branches fan out without crossing. Rings are one cell apart, or wider when
 * the outer leaves would otherwise be closer than one cell.
 */
function rings(nodes: number[], adj: number[][]): Position[] {
  const root = centreOf(nodes, adj);
  const { children } = spanningTree(root, adj);
  const leaves = new Map<number, number>();
  const depthOf = new Map<number, number>();
  const count = (u: number, depth: number): number => {
    depthOf.set(u, depth);
    const kids = children.get(u)!;
    const l = kids.length ? kids.reduce((a, k) => a + count(k, depth + 1), 0) : 1;
    leaves.set(u, l);
    return l;
  };
  const total = count(root, 0);
  const maxDepth = Math.max(...depthOf.values());
  const step = Math.max(SPACING, (total * SPACING) / (2 * Math.PI * Math.max(maxDepth, 1)));
  const at = new Map<number, Position>([[root, { x: 0, y: 0 }]]);
  const place = (u: number, from: number, to: number) => {
    let a = from;
    for (const k of children.get(u)!) {
      const span = ((to - from) * leaves.get(k)!) / leaves.get(u)!;
      at.set(k, polar(step * depthOf.get(k)!, a + span / 2));
      place(k, a, a + span);
      a += span;
    }
  };
  place(root, -Math.PI / 2, (3 * Math.PI) / 2);
  return nodes.map((u) => at.get(u)!);
}

/**
 * Force-directed, by stress majorization: places qubits so the distance
 * between any two is as close as it can be to SPACING times their hop
 * distance. It starts from classical multidimensional scaling, so lines come
 * out straight, rings round and lattices square, and it is deterministic.
 */
function force(nodes: number[], adj: number[][]): Position[] {
  const m = nodes.length;
  if (m === 1) return [{ x: 0, y: 0 }];
  if (m === 2) return [{ x: 0, y: 0 }, { x: SPACING, y: 0 }];
  const D = nodes.map((u) => {
    const d = bfs(u, adj);
    return nodes.map((v) => d[v]);
  });
  let X = mdsStart(D);
  // Scale the start to the target lengths before iterating.
  {
    let num = 0;
    let den = 0;
    for (let i = 0; i < m; i++)
      for (let j = i + 1; j < m; j++) {
        const e = dist(X[i], X[j]);
        num += e / D[i][j];
        den += (e * e) / (D[i][j] * D[i][j]);
      }
    const s = den > 0 ? num / den : 1;
    X = X.map(([x, y]) => [x * s, y * s]);
  }
  // SMACOF with weights 1/d², the usual choice for graph drawing.
  for (let iter = 0; iter < 300; iter++) {
    let moved = 0;
    for (let i = 0; i < m; i++) {
      let sx = 0;
      let sy = 0;
      let sw = 0;
      for (let j = 0; j < m; j++) {
        if (i === j) continue;
        const w = 1 / (D[i][j] * D[i][j]);
        const e = dist(X[i], X[j]) || 1e-9;
        sx += w * (X[j][0] + (D[i][j] * (X[i][0] - X[j][0])) / e);
        sy += w * (X[j][1] + (D[i][j] * (X[i][1] - X[j][1])) / e);
        sw += w;
      }
      const nx = sx / sw;
      const ny = sy / sw;
      moved = Math.max(moved, Math.abs(nx - X[i][0]), Math.abs(ny - X[i][1]));
      X[i] = [nx, ny];
    }
    if (moved < 1e-4) break;
  }
  // Stress stretches edges to make room for longer paths (a lattice's
  // diagonals): scale back so the average edge is one grid cell.
  let total = 0;
  let count = 0;
  nodes.forEach((u, i) =>
    adj[u].forEach((v) => {
      const j = nodes.indexOf(v);
      if (j > i) (total += dist(X[i], X[j])), count++;
    }),
  );
  const k = count ? SPACING / (total / count) : SPACING;
  return X.map(([x, y]) => ({ x: x * k, y: y * k }));
}

/** Classical MDS in two dimensions: the top two eigenvectors of the double-centred squared distances. */
function mdsStart(D: number[][]): [number, number][] {
  const m = D.length;
  const B = D.map((row) => row.map((d) => -0.5 * d * d));
  const rowMean = B.map((row) => row.reduce((a, b) => a + b, 0) / m);
  const all = rowMean.reduce((a, b) => a + b, 0) / m;
  for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) B[i][j] += all - rowMean[i] - rowMean[j];
  const mul = (v: number[]) => B.map((row) => row.reduce((a, b, j) => a + b * v[j], 0));
  const vecs: number[][] = [];
  const vals: number[] = [];
  for (let k = 0; k < 2; k++) {
    // Fixed, uneven start so the result is reproducible and not orthogonal to the answer.
    let v = Array.from({ length: m }, (_, i) => Math.sin(1 + i * (k + 1.618)));
    let lambda = 0;
    for (let it = 0; it < 200; it++) {
      for (const u of vecs) {
        const p = u.reduce((a, b, i) => a + b * v[i], 0);
        v = v.map((x, i) => x - p * u[i]);
      }
      const w = mul(v);
      const norm = Math.hypot(...w) || 1;
      lambda = norm;
      v = w.map((x) => x / norm);
    }
    vecs.push(v);
    vals.push(lambda);
  }
  const s = vals.map((l) => Math.sqrt(Math.max(l, 0)));
  // A tiny wiggle keeps collinear starts (a line) from staying on one axis forever.
  return Array.from({ length: m }, (_, i) => [vecs[0][i] * s[0], vecs[1][i] * s[1] + 1e-3 * Math.sin(i)]);
}

/**
 * Components side by side in rows, one cell apart, largest first, rows about
 * as wide as the whole is tall.
 */
function pack(parts: { nodes: number[]; pos: Position[] }[], n: number): Position[] {
  const boxes = parts.map((p) => {
    const xs = p.pos.map((q) => q.x);
    const ys = p.pos.map((q) => q.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    return { ...p, minX, minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY };
  });
  const area = boxes.reduce((a, b) => a + (b.w + SPACING) * (b.h + SPACING), 0);
  const rowWidth = Math.max(Math.sqrt(area), ...boxes.map((b) => b.w + SPACING));
  const order = [...boxes].sort((a, b) => b.nodes.length - a.nodes.length || a.nodes[0] - b.nodes[0]);
  const out: Position[] = new Array(n);
  let x = 0;
  let y = 0;
  let rowH = 0;
  for (const b of order) {
    if (x > 0 && x + b.w > rowWidth) {
      x = 0;
      y += rowH + SPACING;
      rowH = 0;
    }
    b.nodes.forEach((u, i) => (out[u] = { x: x + b.pos[i].x - b.minX, y: y + b.pos[i].y - b.minY }));
    x += b.w + SPACING;
    rowH = Math.max(rowH, b.h);
  }
  return out;
}

function centre(pos: Position[]): Position[] {
  const xs = pos.map((p) => p.x);
  const ys = pos.map((p) => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  // Keep the centre on a grid line crossing so grid and tree layouts stay on the grid.
  const ox = Math.round(cx / 20) * 20;
  const oy = Math.round(cy / 20) * 20;
  return pos.map((p) => ({ x: p.x - ox, y: p.y - oy }));
}

function polar(r: number, a: number): Position {
  return { x: r * Math.cos(a), y: r * Math.sin(a) };
}

function dist(a: [number, number], b: [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
