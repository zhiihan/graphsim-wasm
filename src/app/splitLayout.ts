// Draws a split decomposition as SVG: one box per node of the tree, qubits as
// circles, markers as squares, and a dashed link between the two markers of a
// pair. Works from plain data, so it is testable without a DOM.

import type { SplitDecomposition, SplitNode } from "../core/splitDecomposition";
import type { Position } from "./sessionData";

/** Colours of the cuts, repeated in this order. */
export const CUT_COLORS = ["#dc2626", "#059669", "#7c3aed", "#0891b2", "#db2777"];
export const cutColor = (split: number) => CUT_COLORS[split % CUT_COLORS.length];

/** Radius of a drawn vertex, and the least distance between two in a box. */
const R = 12;
const STEP = 42;
/** Room around the vertices in a box, between boxes, and for the text under a box. */
const PAD = R + 9;
const GAP = 26;
const CAPTION = 17;
const MIN_BOX = 96;

export interface PlacedNode {
  x: number;
  y: number;
  w: number;
  h: number;
  caption: string;
}

export interface SplitLayout {
  width: number;
  height: number;
  /** Boxes, in the order of the decomposition's nodes. */
  boxes: PlacedNode[];
  /** Where each qubit and marker is drawn. */
  at: Map<number, Position>;
}

export function caption(node: SplitNode, numQubits: number): string {
  if (node.kind === "single") return "single qubit";
  if (node.kind !== "star") return node.kind;
  return node.center! < numQubits ? `star, center ${node.center}` : `star, center marker ${node.center}`;
}

/** For each marker, a qubit on the far side that it stands for: one that has an edge across the split. */
export function representatives(d: SplitDecomposition): Map<number, number> {
  const partner = new Map(d.markerPairs.flatMap(([a, b]) => [[a, b], [b, a]] as [number, number][]));
  const neighbour = new Map<number, number>();
  for (const node of d.nodes)
    for (const [a, b] of node.edges) {
      // Prefer a qubit, so a chain of markers ends as soon as it can.
      if (!neighbour.has(a) || (neighbour.get(a)! >= d.numQubits && b < d.numQubits)) neighbour.set(a, b);
      if (!neighbour.has(b) || (neighbour.get(b)! >= d.numQubits && a < d.numQubits)) neighbour.set(b, a);
    }
  const out = new Map<number, number>();
  for (const m of partner.keys()) {
    let v = m;
    while (v >= d.numQubits) v = neighbour.get(partner.get(v)!)!;
    out.set(m, v);
  }
  return out;
}

const dist = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.y - b.y);

/** Distance from p to the segment ab. */
function toSegment(p: Position, a: Position, b: Position): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}

/**
 * Place a node's vertices. Together with a representative per marker they are
 * vertices of the graph, so they go where the graph has them, if that is
 * readable: not much larger than needed, and no vertex on another's edge.
 * Otherwise they go on a circle, in the same order around, a star's centre
 * in the middle.
 */
function placeVertices(node: SplitNode, where: (v: number) => Position): Position[] {
  const vs = node.vertices;
  const pts = vs.map(where);
  if (vs.length === 1) return [{ x: 0, y: 0 }];
  let min = Infinity;
  pts.forEach((p, i) => pts.slice(i + 1).forEach((q) => (min = Math.min(min, dist(p, q)))));
  if (min > 1e-6) {
    const k = STEP / min;
    const scaled = pts.map((p) => ({ x: p.x * k, y: p.y * k }));
    const span = Math.max(...["x", "y"].map((c) => spread(scaled.map((p) => p[c as "x" | "y"]))));
    const index = new Map(vs.map((v, i) => [v, i]));
    const clear = () =>
      node.edges.every(([a, b]) =>
        vs.every((v, i) => v === a || v === b || toSegment(scaled[i], scaled[index.get(a)!], scaled[index.get(b)!]) > R + 2),
      );
    if (span <= STEP * (1 + 1.5 * Math.sqrt(vs.length)) && clear()) return scaled;
  }
  const mean = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  const angle = (i: number) => Math.atan2(pts[i].y - mean.y, pts[i].x - mean.x);
  const ring = vs.map((_, i) => i).filter((i) => vs[i] !== node.center);
  ring.sort((a, b) => angle(a) - angle(b) || a - b);
  const r = Math.max(ring.length === 2 && node.center === null ? STEP / 2 : STEP, STEP / (2 * Math.sin(Math.PI / Math.max(ring.length, 2))));
  const out: Position[] = vs.map(() => ({ x: 0, y: 0 }));
  ring.forEach((i, k) => {
    const a = Math.PI + (2 * Math.PI * k) / ring.length;
    out[i] = { x: r * Math.cos(a), y: r * Math.sin(a) };
  });
  return out;
}

const spread = (v: number[]) => Math.max(...v) - Math.min(...v);

interface Box {
  w: number;
  h: number;
  pts: Position[];
}

/**
 * Lay the decomposition out about `width` wide. Each connected component is a
 * tree growing down or to the right, whichever is narrower, and components
 * fill rows from left to right.
 */
export function splitLayout(d: SplitDecomposition, positions: Position[], width: number): SplitLayout {
  const rep = representatives(d);
  const where = (v: number) => positions[v < d.numQubits ? v : rep.get(v)!] ?? { x: 0, y: 0 };
  const inner: Box[] = d.nodes.map((node) => {
    const pts = placeVertices(node, where);
    const [x0, y0] = [Math.min(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y))];
    const [iw, ih] = [spread(pts.map((p) => p.x)), spread(pts.map((p) => p.y))];
    const w = Math.max(MIN_BOX, iw + 2 * PAD, 6 * caption(node, d.numQubits).length);
    return { w, h: ih + 2 * PAD, pts: pts.map((p) => ({ x: p.x - x0 + (w - iw) / 2, y: p.y - y0 + PAD })) };
  });

  const owner = new Map(d.nodes.flatMap((node, i) => node.vertices.map((v) => [v, i] as [number, number])));
  const partner = new Map(d.markerPairs.flatMap(([a, b]) => [[a, b], [b, a]] as [number, number][]));
  const boxes: PlacedNode[] = d.nodes.map((node, i) => ({ x: 0, y: 0, w: inner[i].w, h: inner[i].h, caption: caption(node, d.numQubits) }));

  // The trees: nodes are in preorder, so a component's first node is its root.
  const seen = new Set<number>();
  const children: number[][] = d.nodes.map(() => []);
  const trees: number[][] = [];
  d.nodes.forEach((_, root) => {
    if (seen.has(root)) return;
    seen.add(root);
    const order = [root];
    for (const u of order)
      for (const v of d.nodes[u].vertices) {
        const c = partner.has(v) ? owner.get(partner.get(v)!)! : u;
        if (seen.has(c)) continue;
        seen.add(c);
        children[u].push(c);
        order.push(c);
      }
    trees.push(order);
  });

  // `along`: the axis the tree grows in.
  const arrange = (order: number[], down: boolean) => {
    const along = (i: number) => (down ? inner[i].h + CAPTION : inner[i].w);
    const across = (i: number) => (down ? inner[i].w : inner[i].h + CAPTION);
    // Children in the order of their markers around the box, so links cross less.
    const kids = (u: number) => {
      const markerOf = (c: number) => {
        const p = inner[u].pts[d.nodes[u].vertices.findIndex((v) => partner.has(v) && owner.get(partner.get(v)!) === c)];
        const [dx, dy] = [p.x - inner[u].w / 2, p.y - inner[u].h / 2];
        return down ? Math.atan2(dx, dy) : Math.atan2(dy, dx);
      };
      return [...children[u]].sort((a, b) => markerOf(a) - markerOf(b) || a - b);
    };
    const need = new Map<number, number>();
    const row = (u: number) => children[u].reduce((s, c) => s + need.get(c)! + GAP, -GAP);
    for (const u of [...order].reverse()) need.set(u, Math.max(across(u), row(u)));
    const put = new Map<number, Position>();
    const start = new Map([[order[0], { a: 0, c: 0 }]]);
    let [w, h] = [0, 0];
    for (const u of order) {
      const { a, c } = start.get(u)!;
      const mid = c + (need.get(u)! - across(u)) / 2;
      put.set(u, down ? { x: mid, y: a } : { x: a, y: mid });
      w = Math.max(w, put.get(u)!.x + inner[u].w);
      h = Math.max(h, put.get(u)!.y + inner[u].h + CAPTION);
      let at = c + (need.get(u)! - Math.max(0, row(u))) / 2;
      for (const k of kids(u)) {
        start.set(k, { a: a + along(u) + GAP, c: at });
        at += need.get(k)! + GAP;
      }
    }
    return { put, w, h };
  };

  let [x, y, rowH, total] = [0, 0, 0, 0];
  for (const order of trees) {
    const [down, right] = [arrange(order, true), arrange(order, false)];
    // Among those that fit, the one that takes less height.
    const fits = [down, right].filter((t) => t.w <= width);
    const t = fits.length ? fits.reduce((p, q) => (q.h < p.h ? q : p)) : right.w < down.w ? right : down;
    if (x > 0 && x + t.w > width) {
      x = 0;
      y += rowH + GAP / 2;
      rowH = 0;
    }
    for (const [i, p] of t.put) Object.assign(boxes[i], { x: x + p.x, y: y + p.y });
    total = Math.max(total, x + t.w);
    x += t.w + GAP;
    rowH = Math.max(rowH, t.h);
  }

  const at = new Map<number, Position>();
  d.nodes.forEach((node, i) => node.vertices.forEach((v, k) => at.set(v, { x: boxes[i].x + inner[i].pts[k].x, y: boxes[i].y + inner[i].pts[k].y })));
  return { width: total, height: y + rowH, boxes, at };
}

/**
 * The layout as SVG. Elements that can be clicked carry data-split (a marker
 * or a link), data-qubit or data-node (a box). `active` is the highlighted split.
 */
export function splitSvg(d: SplitDecomposition, l: SplitLayout, active: number | null): string {
  const f = (v: number) => v.toFixed(1);
  const M = 2;
  const parts: string[] = [];
  const line = (a: Position, b: Position, cls: string, extra = "") =>
    `<line class="${cls}" x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}"${extra}/>`;
  l.boxes.forEach((b, i) => {
    parts.push(`<rect class="split-box" data-node="${i}" x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" rx="10"/>`);
  });
  for (const node of d.nodes) for (const [a, b] of node.edges) parts.push(line(l.at.get(a)!, l.at.get(b)!, "split-edge"));
  d.markerPairs.forEach(([a, b], k) => {
    const [p, q] = [l.at.get(a)!, l.at.get(b)!];
    // A wide invisible line under the dashed one is easier to click.
    parts.push(
      `<g data-split="${k}" class="split-link${active === k ? " active" : ""}"><title>${splitText(d, k)}</title>${line(p, q, "split-hit")}${line(p, q, "split-dash", ` stroke="${cutColor(k)}"`)}</g>`,
    );
  });
  l.boxes.forEach((b) => {
    parts.push(`<text class="split-caption" x="${f(b.x + b.w / 2)}" y="${f(b.y + b.h + 12)}">${b.caption}</text>`);
  });
  const splitOf = new Map(d.markerPairs.flatMap(([a, b], k) => [[a, k], [b, k]] as [number, number][]));
  for (const [v, p] of l.at) {
    const k = splitOf.get(v);
    parts.push(
      k === undefined
        ? `<g data-qubit="${v}" class="split-qubit"><circle cx="${f(p.x)}" cy="${f(p.y)}" r="${R}"/><text x="${f(p.x)}" y="${f(p.y)}">${v}</text></g>`
        : `<g data-split="${k}" class="split-marker"><title>Marker ${v}: ${splitText(d, k)}</title><rect x="${f(p.x - R * 0.9)}" y="${f(p.y - R * 0.9)}" width="${f(R * 1.8)}" height="${f(R * 1.8)}" rx="2"/><text x="${f(p.x)}" y="${f(p.y)}">${v}</text></g>`,
    );
  }
  const [w, h] = [l.width + 2 * M, l.height + 2 * M];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-M} ${-M} ${f(w)} ${f(h)}" width="${f(w)}" height="${f(h)}" role="img" aria-label="Split decomposition">${parts.join("")}</svg>`;
}

/** The two sides of split k, within its connected component: "{0, 5} | {1, 2, 3, 4}". */
export function splitText(d: SplitDecomposition, k: number): string {
  const [a, b] = splitSides(d, k);
  const set = (s: number[]) => `{${s.length > 12 ? `${s.slice(0, 10).join(", ")}, … ${s.length} qubits` : s.join(", ")}}`;
  return `${set(a)} | ${set(b)}`;
}

/** Both sides of split k: the smaller one, and the rest of the connected component. */
export function splitSides(d: SplitDecomposition, k: number): [number[], number[]] {
  const small = new Set(d.splits[k]);
  const owner = new Map(d.nodes.flatMap((node, i) => node.vertices.map((v) => [v, i] as [number, number])));
  const partner = new Map(d.markerPairs.flatMap(([a, b]) => [[a, b], [b, a]] as [number, number][]));
  const component = new Set([owner.get(d.markerPairs[k][0])!]);
  const rest: number[] = [];
  for (const i of component)
    for (const v of d.nodes[i].vertices) {
      if (partner.has(v)) component.add(owner.get(partner.get(v)!)!);
      else if (!small.has(v)) rest.push(v);
    }
  return [d.splits[k], rest.sort((a, b) => a - b)];
}
