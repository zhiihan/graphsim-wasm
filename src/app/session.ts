// Editing session for the 2D app: the quantum state, node positions, named
// qubit styles and labels, the move log, and undo/redo. No DOM code here, so it can be unit tested.

import {
  ClusterState,
  type Basis,
  type Force,
  type FusionForce,
  type FusionMode,
  type FusionType,
} from "../core/clusterState";
import {
  cleanLabel,
  cleanStylePatch,
  cloneStyles,
  newStyleId,
  parseStyles,
  sameStyles,
  starterStyles,
  type QubitStyle,
} from "./qubitStyles";

export interface Position {
  x: number;
  y: number;
}

export type Operation =
  | { kind: "measure"; basis: Basis; force: Force }
  | { kind: "fusion"; type: FusionType; mode: FusionMode; force: FusionForce }
  | { kind: "single"; gate: "X" | "Y" | "Z" | "H" | "S" | "S_DAG" | "LC" | "LCR" }
  | { kind: "pair"; gate: "CX" | "CZ" }
  | { kind: "edges"; action: "add" | "remove" | "toggle" }
  | { kind: "addNode" }
  | { kind: "removeNodes" }
  | { kind: "duplicate" };

export interface Result {
  ok: boolean;
  message: string;
}

interface Snapshot {
  state: ClusterState;
  positions: Position[];
  styles: QubitStyle[];
  styleOf: (string | null)[];
  labelOf: (string | null)[];
  log: string[];
}

/** What can be read back from a JSON export besides the state. */
interface Extras {
  positions?: Position[];
  styles?: QubitStyle[];
  styleOf?: (string | null)[];
  labelOf?: (string | null)[];
}

const MAX_HISTORY = 100;
const OFFSET = 50;

const SINGLE_NAMES = { LC: "local complementation", LCR: "LC rewrite" } as Record<string, string>;

export class Session {
  state: ClusterState;
  /** positions[i] is where qubit i is drawn. */
  positions: Position[];
  /** Named styles for the "Custom" drawing, in legend order. */
  styles: QubitStyle[] = starterStyles();
  /** styleOf[i] is the id of qubit i's style, or null. */
  styleOf: (string | null)[];
  /** labelOf[i] is qubit i's own label, or null. It wins over its style's label. */
  labelOf: (string | null)[];
  log: string[];
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];

  constructor(state = new ClusterState(), positions?: Position[], log: string[] = []) {
    this.state = state;
    this.positions = positions ?? defaultPositions(state.numNodes);
    this.styleOf = Array(state.numNodes).fill(null);
    this.labelOf = Array(state.numNodes).fill(null);
    this.log = log;
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  private snapshot(): Snapshot {
    return {
      state: this.state.copy(),
      positions: this.positions.map((p) => ({ ...p })),
      styles: cloneStyles(this.styles),
      styleOf: [...this.styleOf],
      labelOf: [...this.labelOf],
      log: [...this.log],
    };
  }

  private restore(s: Snapshot) {
    this.state.dispose();
    this.state = s.state;
    this.positions = s.positions;
    this.styles = s.styles;
    this.styleOf = s.styleOf;
    this.labelOf = s.labelOf;
    this.log = s.log;
  }

  private static drop(stack: Snapshot[]) {
    for (const s of stack) s.state.dispose();
    stack.length = 0;
  }

  /** Run `change`; keep an undo step only if it succeeds. */
  private transaction(change: () => string): Result {
    const before = this.snapshot();
    try {
      const message = change();
      this.syncQubitArrays();
      this.undoStack.push(before);
      if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift()!.state.dispose();
      Session.drop(this.redoStack);
      return { ok: true, message };
    } catch (e) {
      this.restore(before);
      return { ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  undo(): Result {
    const s = this.undoStack.pop();
    if (!s) return { ok: false, message: "Nothing to undo" };
    this.redoStack.push(this.snapshot());
    this.restore(s);
    return { ok: true, message: "Undone" };
  }

  redo(): Result {
    const s = this.redoStack.pop();
    if (!s) return { ok: false, message: "Nothing to redo" };
    this.undoStack.push(this.snapshot());
    this.restore(s);
    return { ok: true, message: "Redone" };
  }

  /** Keep styleOf and labelOf one entry per qubit, whatever an operation did. */
  private syncQubitArrays() {
    const n = this.state.numNodes;
    const fit = (a: (string | null)[]) => (a.length > n ? a.slice(0, n) : [...a, ...Array<null>(n - a.length).fill(null)]);
    const ids = new Set(this.styles.map((s) => s.id));
    this.styleOf = fit(this.styleOf).map((id) => (id !== null && ids.has(id) ? id : null));
    this.labelOf = fit(this.labelOf);
  }

  /** Moving nodes is not an undo step (matches dragging in the Python app). */
  setPosition(qubit: number, pos: Position) {
    if (qubit >= 0 && qubit < this.positions.length) this.positions[qubit] = { x: pos.x, y: pos.y };
  }

  /** Replace everything with a new state (undoable). */
  load(state: ClusterState, extras: Extras = {}, log?: string[], message = "Loaded graph"): Result {
    return this.transaction(() => {
      this.state.dispose();
      this.state = state;
      this.positions = extras.positions ?? defaultPositions(state.numNodes);
      this.styles = extras.styles ? cloneStyles(extras.styles) : starterStyles();
      this.styleOf = extras.styleOf ? [...extras.styleOf] : [];
      this.labelOf = extras.labelOf ? [...extras.labelOf] : [];
      this.log = log ?? [];
      return `${message} (${state.numNodes} qubits)`;
    });
  }

  /** Load a script or JSON document. */
  loadText(text: string): Result {
    const trimmed = text.trim();
    if (!trimmed) return { ok: false, message: "Error: nothing to load" };
    try {
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        const data = JSON.parse(trimmed);
        const state = ClusterState.fromJSON(data);
        return this.load(state, { positions: positionsFromJSON(data, state.numNodes), ...stylesFromJSON(data, state.numNodes) }, [], "Loaded JSON");
      }
      const { state, log } = ClusterState.fromStringWithLog(trimmed);
      return this.load(state, {}, log.split("\n"), "Loaded script");
    } catch (e) {
      return { ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  reset(): Result {
    return this.load(new ClusterState(), { positions: [] }, [], "Reset");
  }

  /**
   * Node-link JSON (readable by the Python app) with positions added to each
   * node. Styles and labels are written only once used: each node's style id
   * and label go in its data, the style definitions in the graph attrs.
   */
  toJSON() {
    const json = this.state.toJSON();
    json.nodes.forEach((n, i) => {
      const d = n.data as Record<string, unknown>;
      d.position = this.positions[i];
      if (this.styleOf[i] != null) d.style = this.styleOf[i];
      if (this.labelOf[i] != null) d.label = this.labelOf[i];
    });
    const used = this.styleOf.some((s) => s != null) || this.labelOf.some((l) => l != null);
    if (used || !sameStyles(this.styles, starterStyles())) {
      (json as { attrs: unknown }).attrs = { styles: cloneStyles(this.styles) };
    }
    return json;
  }

  /**
   * The State tab's table as CSV (RFC 4180, CRLF line ends): one row per
   * qubit with its VOP, neighbours and stabilizer generator. Unlike the tab,
   * every qubit is written.
   */
  toCSV() {
    const s = this.state;
    const adj = s.adjacencyList;
    const stabs = s.stabilizers;
    const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const rows = [["Qubit", "VOP", "Neighbors", "Stabilizer"]];
    s.vertexOperators.forEach((vop, i) => rows.push([String(i), vop, adj[i].join(" "), stabs[i] ?? ""]));
    return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  }

  // ------------------------------------------------------------ styles and labels

  styleById(id: string | null | undefined): QubitStyle | undefined {
    return id == null ? undefined : this.styles.find((s) => s.id === id);
  }

  /** Give `qubits` a style (by id), or no style with null. Undoable, not in the move log. */
  assignStyle(qubits: number[], id: string | null): Result {
    const style = this.styleById(id);
    if (id !== null && !style) return { ok: false, message: "Error: no such style" };
    const qs = this.validQubits(qubits);
    if (!qs.length) return { ok: false, message: "Select one or more qubits first" };
    return this.transaction(() => {
      for (const q of qs) this.styleOf[q] = id;
      return style ? `Styled ${fmt(qs)} as ${style.name}` : `Cleared the style of ${fmt(qs)}`;
    });
  }

  /**
   * Give `qubits` their own label, or clear it with null or "". `{i}` in the
   * text becomes each qubit's index when drawn. Undoable, not in the move log.
   */
  setLabel(qubits: number[], text: string | null): Result {
    const label = text === null ? null : cleanLabel(text) || null;
    const qs = this.validQubits(qubits);
    if (!qs.length) return { ok: false, message: "Select one or more qubits first" };
    return this.transaction(() => {
      for (const q of qs) this.labelOf[q] = label;
      return label === null ? `Cleared the label of ${fmt(qs)}` : `Labelled ${fmt(qs)} "${label}"`;
    });
  }

  /** Add a style; `id` in the result is the new style's id. */
  addStyle(fields: Partial<Omit<QubitStyle, "id">> = {}): Result & { id?: string } {
    const id = newStyleId(this.styles);
    const patch = cleanStylePatch(fields);
    let name = patch.name ?? "New style";
    for (let n = 2; this.styles.some((s) => s.name === name); n++) name = `${patch.name ?? "New style"} ${n}`;
    const r = this.transaction(() => {
      this.styles.push({ id, shape: "ellipse", outline: "solid", fill: null, label: "", ...patch, name });
      return `Added style ${name}`;
    });
    return r.ok ? { ...r, id } : r;
  }

  /** Change a style's fields. Invalid fields are ignored. */
  updateStyle(id: string, fields: Partial<Omit<QubitStyle, "id">>): Result {
    const i = this.styles.findIndex((s) => s.id === id);
    if (i < 0) return { ok: false, message: "Error: no such style" };
    const patch = cleanStylePatch(fields);
    if (!Object.keys(patch).length) return { ok: false, message: "Nothing to change" };
    return this.transaction(() => {
      this.styles[i] = { ...this.styles[i], ...patch };
      return `Changed style ${this.styles[i].name}`;
    });
  }

  /** Delete a style; its qubits go back to no style. */
  deleteStyle(id: string): Result {
    const style = this.styleById(id);
    if (!style) return { ok: false, message: "Error: no such style" };
    return this.transaction(() => {
      this.styles = this.styles.filter((s) => s.id !== id);
      this.styleOf = this.styleOf.map((s) => (s === id ? null : s));
      return `Deleted style ${style.name}`;
    });
  }

  /** Qubits that have style `id`. */
  qubitsWithStyle(id: string): number[] {
    return this.styleOf.flatMap((s, i) => (s === id ? [i] : []));
  }

  private validQubits(qubits: number[]): number[] {
    const n = this.state.numNodes;
    return [...new Set(qubits)].filter((q) => Number.isInteger(q) && q >= 0 && q < n);
  }

  /**
   * Apply an operation to the selected qubits, in selection order. With no
   * qubits selected, edge operations use `selectedEdges` instead.
   */
  apply(op: Operation, selected: number[], selectedEdges: [number, number][] = []): Result {
    const sel = [...new Set(selected)];
    const n = this.state.numNodes;
    if (sel.some((q) => q < 0 || q >= n)) return { ok: false, message: "Error: selection is out of date" };

    if (op.kind === "edges" && sel.length === 0 && selectedEdges.length > 0) {
      return this.transaction(() => {
        const method = edgeMethod(op.action);
        for (const [a, b] of selectedEdges) {
          this.state[method](a, b);
          this.log.push(`${edgeLogName(op.action)} ${a} ${b}`);
        }
        return `${edgeVerb(op.action)} ${selectedEdges.length} edge${selectedEdges.length > 1 ? "s" : ""}`;
      });
    }
    if (sel.length === 0 && op.kind !== "addNode") return { ok: false, message: "Select one or more qubits first" };

    const s = this.state;
    const list = sel.join(" ");
    switch (op.kind) {
      case "measure":
        return this.transaction(() => {
          const outcomes = sel.map((q) => s.measure(q, op.force, op.basis));
          this.log.push(`M${op.basis}${op.force === -1 ? "" : `[${op.force}]`} ${list}`);
          this.log.push(`# OUTCOME ${outcomes.join(" ")}`);
          return `Measured ${fmt(sel)} in ${op.basis}: outcomes ${fmt(outcomes)}`;
        });

      case "fusion":
        return this.transaction(() => {
          const pairs = toPairs(sel, "Fusion");
          const outcomes = pairs.flatMap(([a, b]) => s.fusionGate(a, b, op.type, op.mode, op.force));
          this.log.push(`FUSION_GATE[${op.type}] ${list}`);
          const note = op.mode !== "success" || op.force !== 0 ? ` mode=${op.mode} force=${op.force}` : "";
          this.log.push(`#${note} OUTCOME ${outcomes.join(" ")}`);
          return `Fusion ${op.type} on ${fmt(sel)}: outcomes ${fmt(outcomes)}`;
        });

      case "single":
        return this.transaction(() => {
          for (const q of sel) {
            if (op.gate === "LC") s.localComplementation(q);
            else if (op.gate === "LCR") s.localComplementationRewrite(q);
            else s[op.gate](q);
          }
          this.log.push(`${op.gate} ${list}`);
          return `Applied ${SINGLE_NAMES[op.gate] ?? op.gate} to ${fmt(sel)}`;
        });

      case "pair":
        return this.transaction(() => {
          for (const [a, b] of toPairs(sel, op.gate)) s[op.gate](a, b);
          this.log.push(`${op.gate} ${list}`);
          return `Applied ${op.gate} to ${fmt(sel)}`;
        });

      case "edges":
        return this.transaction(() => {
          if (sel.length < 2) throw new Error("Select at least two qubits");
          const method = edgeMethod(op.action);
          for (let i = 0; i < sel.length; i++) for (let j = i + 1; j < sel.length; j++) s[method](sel[i], sel[j]);
          this.log.push(`${edgeLogName(op.action)} ${list}`);
          return `${edgeVerb(op.action)} edges among ${fmt(sel)}`;
        });

      case "addNode":
        return this.transaction(() => {
          const idx = s.addNode();
          for (const q of sel) s.addEdge(idx, q);
          this.positions.push(sel.length ? offsetFrom(sel.map((q) => this.positions[q])) : freeSpot(this.positions));
          this.styleOf.push(null);
          this.labelOf.push(null);
          this.log.push(`ADD_NODE ${idx}`);
          for (const q of sel) this.log.push(`ADD_EDGE ${idx} ${q}`);
          return sel.length ? `Added node ${idx} connected to ${fmt(sel)}` : `Added node ${idx}`;
        });

      case "removeNodes":
        return this.transaction(() => {
          s.removeNode(sel);
          const drop = new Set(sel);
          this.positions = this.positions.filter((_, i) => !drop.has(i));
          this.styleOf = this.styleOf.filter((_, i) => !drop.has(i));
          this.labelOf = this.labelOf.filter((_, i) => !drop.has(i));
          this.log.push(`REMOVE_NODE ${list}`);
          return `Removed ${fmt(sel)}`;
        });

      case "duplicate":
        return this.transaction(() => {
          const ordered = [...sel].sort((a, b) => a - b);
          const next = s.duplicate(ordered);
          s.dispose();
          this.state = next;
          for (const q of ordered) {
            const p = this.positions[q];
            this.positions.push({ x: p.x + OFFSET, y: p.y + OFFSET });
            this.styleOf.push(this.styleOf[q] ?? null);
            this.labelOf.push(this.labelOf[q] ?? null);
          }
          this.log.push(`DUPLICATE ${ordered.join(" ")}`);
          return `Copied ${fmt(ordered)} to ${fmt(ordered.map((_, i) => n + i))}`;
        });
    }
  }
}

function fmt(xs: number[]) {
  return `[${xs.join(", ")}]`;
}

function toPairs(qs: number[], what: string): [number, number][] {
  if (qs.length % 2 !== 0) throw new Error(`${what} needs an even number of qubits (pairs in the order selected)`);
  const out: [number, number][] = [];
  for (let i = 0; i < qs.length; i += 2) out.push([qs[i], qs[i + 1]]);
  return out;
}

function edgeMethod(action: "add" | "remove" | "toggle") {
  return action === "add" ? "addEdge" : action === "remove" ? "removeEdge" : "toggleEdge";
}

function edgeVerb(action: "add" | "remove" | "toggle") {
  return action === "add" ? "Added" : action === "remove" ? "Removed" : "Toggled";
}

function edgeLogName(action: "add" | "remove" | "toggle") {
  return action === "add" ? "ADD_EDGE" : action === "remove" ? "REMOVE_EDGE" : "TOGGLE_EDGE";
}

function offsetFrom(ps: Position[]): Position {
  const x = ps.reduce((a, p) => a + p.x, 0) / ps.length;
  const y = ps.reduce((a, p) => a + p.y, 0) / ps.length;
  return { x: x + OFFSET, y: y + OFFSET };
}

function freeSpot(ps: Position[]): Position {
  if (ps.length === 0) return { x: 0, y: 0 };
  const maxX = Math.max(...ps.map((p) => p.x));
  const minY = Math.min(...ps.map((p) => p.y));
  return { x: maxX + 2 * OFFSET, y: minY };
}

/** Qubits on a circle, a reasonable start for any graph. */
export function defaultPositions(n: number): Position[] {
  const r = Math.max(80, n * 18);
  return Array.from({ length: n }, (_, i) => ({
    x: n === 1 ? 0 : Math.round(r * Math.cos((2 * Math.PI * i) / n - Math.PI / 2)),
    y: n === 1 ? 0 : Math.round(r * Math.sin((2 * Math.PI * i) / n - Math.PI / 2)),
  }));
}

/** Positions stored in our JSON export, or a Cytoscape export, if present. */
function positionsFromJSON(data: any, n: number): Position[] | undefined {
  let ps: (Position | undefined)[] = [];
  if (Array.isArray(data?.nodes)) ps = data.nodes.map((nd: any) => nd?.data?.position);
  else {
    const els: any[] = Array.isArray(data) ? data : (data?.elements?.nodes ?? []);
    ps = els.filter((e) => e?.data && e.data.source === undefined).map((e) => e.position);
  }
  const valid = ps.length === n && ps.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
  return valid ? (ps as Position[]).map((p) => ({ x: p.x, y: p.y })) : undefined;
}

/** Styles and labels stored in our JSON export, if present. */
function stylesFromJSON(data: any, n: number): Extras {
  const styles = parseStyles(data?.attrs?.styles) ?? undefined;
  if (!Array.isArray(data?.nodes) || data.nodes.length !== n) return { styles };
  const ids = new Set((styles ?? starterStyles()).map((s) => s.id));
  const styleOf = data.nodes.map((nd: any) => {
    const id = nd?.data?.style;
    return typeof id === "string" && ids.has(id) ? id : null;
  });
  const labelOf = data.nodes.map((nd: any) => {
    const l = nd?.data?.label;
    return typeof l === "string" && cleanLabel(l) ? cleanLabel(l) : null;
  });
  return { styles, styleOf, labelOf };
}
