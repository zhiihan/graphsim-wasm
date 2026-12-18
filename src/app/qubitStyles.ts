// Named per-qubit styles for the "Custom" node drawing: a shape, outline,
// optional fixed fill and optional label that mark what a qubit is for
// (input, output, ancilla, …). Pure data and geometry, no DOM, so it can be
// tested.
//
// Shape, outline and label describe a qubit's role and do not change as gates
// are applied. Fill is state: by default a styled qubit keeps its VOP colour,
// and a style has to opt in to a fixed colour.

import { isHex } from "./palette";

/** Node shapes, by their Cytoscape names, with their labels in the UI. */
export const SHAPES = {
  ellipse: "Circle",
  rectangle: "Square",
  "round-rectangle": "Rounded square",
  diamond: "Diamond",
  triangle: "Triangle",
  hexagon: "Hexagon",
  star: "Star",
} as const;
export type Shape = keyof typeof SHAPES;

/** Outline styles with their labels in the UI. */
export const OUTLINES = {
  solid: "Solid",
  dashed: "Dashed",
  dotted: "Dotted",
  double: "Double",
  none: "None",
} as const;
export type Outline = keyof typeof OUTLINES;

export interface QubitStyle {
  /** Stable id: qubits refer to it, so renaming a style keeps them assigned. */
  id: string;
  name: string;
  shape: Shape;
  outline: Outline;
  /** Fixed fill colour, or null to keep the VOP colour (the default). */
  fill: string | null;
  /** Label for qubits with this style; empty keeps the normal label. `{i}` is the qubit index. */
  label: string;
}

/** Longest name and label, so they still fit in the UI and in a node. */
export const MAX_NAME = 24;
export const MAX_LABEL = 12;

/** Styles every new graph starts with. */
export function starterStyles(): QubitStyle[] {
  return [
    { id: "input", name: "Input", shape: "rectangle", outline: "solid", fill: null, label: "" },
    { id: "output", name: "Output", shape: "diamond", outline: "double", fill: null, label: "" },
    { id: "ancilla", name: "Ancilla", shape: "ellipse", outline: "dashed", fill: null, label: "" },
  ];
}

export function cloneStyles(styles: QubitStyle[]): QubitStyle[] {
  return styles.map((s) => ({ ...s }));
}

export function sameStyles(a: QubitStyle[], b: QubitStyle[]): boolean {
  const keys: (keyof QubitStyle)[] = ["id", "name", "shape", "outline", "fill", "label"];
  return a.length === b.length && a.every((s, i) => keys.every((k) => s[k] === b[i][k]));
}

/** An id not used by any of `styles`. */
export function newStyleId(styles: QubitStyle[]): string {
  const used = new Set(styles.map((s) => s.id));
  let n = styles.length + 1;
  while (used.has(`s${n}`)) n++;
  return `s${n}`;
}

/** A label template with `{i}` replaced by the qubit index. */
export function expandLabel(template: string, qubit: number): string {
  return template.replace(/\{i\}/g, String(qubit));
}

/** Clean a label typed by the user: trimmed and cut to MAX_LABEL characters. */
export function cleanLabel(text: string): string {
  return [...text.trim()].slice(0, MAX_LABEL).join("");
}

/** Keep the valid fields of a partial style; anything else is dropped. */
export function cleanStylePatch(data: unknown): Partial<Omit<QubitStyle, "id">> {
  const out: Partial<Omit<QubitStyle, "id">> = {};
  if (!data || typeof data !== "object") return out;
  const { name, shape, outline, fill, label } = data as Record<string, unknown>;
  if (typeof name === "string" && name.trim()) out.name = [...name.trim()].slice(0, MAX_NAME).join("");
  if (typeof shape === "string" && Object.hasOwn(SHAPES, shape)) out.shape = shape as Shape;
  if (typeof outline === "string" && Object.hasOwn(OUTLINES, outline)) out.outline = outline as Outline;
  if (fill === null) out.fill = null;
  else if (isHex(fill)) out.fill = fill.toLowerCase();
  if (typeof label === "string") out.label = cleanLabel(label);
  return out;
}

/**
 * Read style definitions from untrusted JSON. Entries without a usable id
 * or name are dropped, and so are repeated ids. Returns null when `data` is
 * not a list.
 */
export function parseStyles(data: unknown): QubitStyle[] | null {
  if (!Array.isArray(data)) return null;
  const out: QubitStyle[] = [];
  const seen = new Set<string>();
  for (const d of data) {
    if (!d || typeof d !== "object") continue;
    const id = (d as Record<string, unknown>).id;
    if (typeof id !== "string" || !id || id.length > 64 || seen.has(id)) continue;
    const patch = cleanStylePatch(d);
    if (!patch.name) continue;
    seen.add(id);
    out.push({ id, name: patch.name, shape: "ellipse", outline: "solid", fill: null, label: "", ...patch });
  }
  return out;
}

/** Cytoscape border width for an outline. A double line needs room for both lines. */
export function outlineWidth(outline: Outline): number {
  return outline === "none" ? 0 : outline === "double" ? 5 : outline === "dotted" ? 2.5 : 2;
}

// ------------------------------------------------------------ geometry

/** Cytoscape's regular polygon (renderer `generateUnitNgonPoints`). */
function ngon(sides: number, rotation = 0): number[] {
  const step = (2 * Math.PI) / sides;
  const start = (sides % 2 === 0 ? Math.PI / 2 + step / 2 : Math.PI / 2) + rotation;
  return Array.from({ length: sides }, (_, i) => [Math.cos(start + i * step), Math.sin(-(start + i * step))]).flat();
}

/** Stretch a polygon to fill [-1, 1]², as Cytoscape's `fitPolygonToSquare` does. */
function fitToSquare(p: number[]): number[] {
  const xs = p.filter((_, i) => i % 2 === 0);
  const ys = p.filter((_, i) => i % 2 === 1);
  const sx = 2 / (Math.max(...xs) - Math.min(...xs));
  const sy = 2 / (Math.max(...ys) - Math.min(...ys));
  const out = p.map((v, i) => v * (i % 2 === 0 ? sx : sy));
  const minY = Math.min(...out.filter((_, i) => i % 2 === 1));
  return minY < -1 ? out.map((v, i) => (i % 2 === 1 ? v + (-1 - minY) : v)) : out;
}

function star(): number[] {
  const outer = ngon(5);
  const r = 0.5 * (3 - Math.sqrt(5)) * 1.57;
  const inner = ngon(5, Math.PI / 5).map((v) => v * r);
  const pts: number[] = [];
  for (let i = 0; i < 5; i++) pts.push(outer[2 * i], outer[2 * i + 1], inner[2 * i], inner[2 * i + 1]);
  return fitToSquare(pts);
}

/** Polygon corners in [-1, 1]², as Cytoscape draws each shape. */
export const POLYGONS: Partial<Record<Shape, number[]>> = {
  triangle: fitToSquare(ngon(3)),
  rectangle: fitToSquare(ngon(4)),
  diamond: [0, 1, 1, 0, 0, -1, -1, 0],
  hexagon: fitToSquare(ngon(6)),
  star: star(),
};

/**
 * Cytoscape style for a shape: its name, or "polygon" with explicit points.
 * Cytoscape's hit test casts a vertical ray through the pointer and counts a
 * vertex straight above or below twice, so clicks exactly on the centre column
 * of a diamond or star miss. Nudging the centre-line vertices by a hair keeps
 * the drawing and fixes the hit test.
 */
export function cytoscapeShape(shape: Shape): { shape: string; points: string } {
  const p = shape === "diamond" || shape === "star" ? POLYGONS[shape]! : null;
  if (!p) return { shape, points: DEFAULT_POLYGON_POINTS };
  const nudged = p.map((v, i) => (i % 2 === 0 && Math.abs(v) < 1e-6 ? 1e-3 : v));
  return { shape: "polygon", points: nudged.map((v) => +v.toFixed(5)).join(" ") };
}
const DEFAULT_POLYGON_POINTS = "-1 -1 1 -1 1 1 -1 1";

/**
 * An SVG element drawing `shape` centred on (x, y) with half-size `r`,
 * matching Cytoscape. `attrs` is added to the element (fill, stroke, …).
 */
export function svgShape(shape: Shape, x: number, y: number, r: number, attrs = ""): string {
  const n = (v: number) => +v.toFixed(2);
  if (shape === "ellipse") return `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" ${attrs}/>`;
  if (shape === "round-rectangle") {
    // Cytoscape's corner radius: min(w/4, h/4, 8).
    const rx = Math.min(r / 2, 8);
    return `<rect x="${n(x - r)}" y="${n(y - r)}" width="${n(2 * r)}" height="${n(2 * r)}" rx="${n(rx)}" ${attrs}/>`;
  }
  const p = POLYGONS[shape]!;
  const pts: string[] = [];
  for (let i = 0; i < p.length; i += 2) pts.push(`${n(x + p[i] * r)},${n(y + p[i + 1] * r)}`);
  return `<polygon points="${pts.join(" ")}" ${attrs}/>`;
}

/**
 * SVG for a node outline: stroke attributes for solid, dashed and dotted, or
 * an extra inner shape for double. `r` is the node's half-size.
 */
export function svgOutline(shape: Shape, outline: Outline, x: number, y: number, r: number, color: string, fill: string): string {
  const stroke = (w: number, extra = "") => `fill="${fill}" stroke="${color}" stroke-width="${w}"${extra}`;
  switch (outline) {
    case "none":
      return svgShape(shape, x, y, r, `fill="${fill}" stroke="none"`);
    case "dashed":
      return svgShape(shape, x, y, r, stroke(2, ` stroke-dasharray="6 4"`));
    case "dotted":
      return svgShape(shape, x, y, r, stroke(2.5, ` stroke-dasharray="0.1 5" stroke-linecap="round"`));
    case "double":
      return (
        svgShape(shape, x, y, r, stroke(1.6)) + svgShape(shape, x, y, r - 3.4, `fill="none" stroke="${color}" stroke-width="1.6"`)
      );
    default:
      return svgShape(shape, x, y, r, stroke(2));
  }
}
