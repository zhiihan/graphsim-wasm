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
import { DECORATIONS, stabilizerGraph } from "../core/stabilizerGraph";
import { cleanGroupName, cloneGroups, newGroupId, newGroupName, nextGroupColor, parseGroups, type QubitGroup } from "./qubitGroups";

export interface Position {
  x: number;
  y: number;
}

export type Operation =
  | { kind: "measure"; basis: Basis; force: Force }
  | { kind: "fusion"; type: FusionType; mode: FusionMode; force: FusionForce }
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
  groups: QubitGroup[];
  groupOf: (string | null)[];
  log: string[];
}

/** What can be read back from a JSON export besides the state. */
interface Extras {
  positions?: Position[];
  styles?: QubitStyle[];
  styleOf?: (string | null)[];
  labelOf?: (string | null)[];
  groups?: QubitGroup[];
  groupOf?: (string | null)[];
}

const MAX_HISTORY = 100;
const OFFSET = 50;

export const SINGLE_GATES = ["X", "Y", "Z", "H", "S", "S_DAG", "SQRT_X", "SQRT_X_DAG", "SQRT_Y", "SQRT_Y_DAG", "LC", "LCR"] as const;
export type SingleGate = (typeof SINGLE_GATES)[number];

const SINGLE_NAMES = {
  LC: "local complementation",
  LCR: "LC rewrite",
  S_DAG: "S†",
  SQRT_X: "√X",
  SQRT_X_DAG: "√X†",
  SQRT_Y: "√Y",
  SQRT_Y_DAG: "√Y†",
} as Record<string, string>;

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
  /** Groups of qubits, drawn as boxes. Only groups with members are kept. */
  groups: QubitGroup[] = [];
  /** groupOf[i] is the id of qubit i's group, or null. */
  groupOf: (string | null)[];
  log: string[];
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];

  constructor(state = new ClusterState(), positions?: Position[], log: string[] = []) {
    this.state = state;
    this.positions = positions ?? defaultPositions(state.numNodes);
    this.styleOf = Array(state.numNodes).fill(null);
    this.labelOf = Array(state.numNodes).fill(null);
    this.groupOf = Array(state.numNodes).fill(null);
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
      groups: cloneGroups(this.groups),
      groupOf: [...this.groupOf],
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
    this.groups = s.groups;
    this.groupOf = s.groupOf;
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

  /**
   * Keep styleOf, labelOf and groupOf one entry per qubit, whatever an
   * operation did, and drop groups left with no members.
   */
  private syncQubitArrays() {
    const n = this.state.numNodes;
    const fit = (a: (string | null)[]) => (a.length > n ? a.slice(0, n) : [...a, ...Array<null>(n - a.length).fill(null)]);
    const ids = new Set(this.styles.map((s) => s.id));
    this.styleOf = fit(this.styleOf).map((id) => (id !== null && ids.has(id) ? id : null));
    this.labelOf = fit(this.labelOf);
    const groupIds = new Set(this.groups.map((g) => g.id));
    this.groupOf = fit(this.groupOf).map((id) => (id !== null && groupIds.has(id) ? id : null));
    const used = new Set(this.groupOf);
    this.groups = this.groups.filter((g) => used.has(g.id));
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
      this.groups = extras.groups ? cloneGroups(extras.groups) : [];
      this.groupOf = extras.groupOf ? [...extras.groupOf] : [];
      this.log = log ?? [];
      return `${message} (${state.numNodes} qubits)`;
    });
  }

  /**
   * Show another state on the same qubits, such as a step of a Stim circuit.
   * Not an undo step: positions, styles, groups and the move log stay as they are.
   */
  showState(state: ClusterState): void {
    if (state.numNodes !== this.state.numNodes) throw new Error(`Expected ${this.state.numNodes} qubits, got ${state.numNodes}`);
    this.state.dispose();
    this.state = state;
  }

  /** Load a script or JSON document. */
  loadText(text: string): Result {
    const trimmed = text.trim();
    if (!trimmed) return { ok: false, message: "Error: nothing to load" };
    try {
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        const data = JSON.parse(trimmed);
        const state = ClusterState.fromJSON(data);
        return this.load(state, extrasFromJSON(data, state.numNodes), [], "Loaded JSON");
      }
      const { state, log } = ClusterState.fromStringWithLog(trimmed);
      return this.load(state, {}, log.split("\n"), "Loaded script");
    } catch (e) {
      return { ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  /** Load node-link JSON (as written by toJSON) with its extras, and set the move log. */
  loadJSON(data: object, log: string[] = [], message = "Loaded JSON"): Result {
    try {
      const state = ClusterState.fromJSON(data);
      return this.load(state, extrasFromJSON(data, state.numNodes), log, message);
    } catch (e) {
      return { ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  /**
   * Add the graph in a JSON document (as written by toJSON) next to the
   * current one, keeping its positions, styles, labels and groups. If it has
   * no groups, its qubits become one new group named `name`. Undoable. The
   * move log gets the new qubits and edges, so replaying it still gives the
   * same state.
   */
  importJSON(text: string, name = "Imported"): Result {
    let other: ClusterState;
    let extras: Extras;
    try {
      const data = JSON.parse(text.trim());
      other = ClusterState.fromJSON(data);
      extras = extrasFromJSON(data, other.numNodes);
    } catch (e) {
      return { ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` };
    }
    const k = other.numNodes;
    if (k === 0) {
      other.dispose();
      return { ok: false, message: "Error: the file has no qubits" };
    }
    const n = this.state.numNodes;
    return this.transaction(() => {
      const vops = other.vertexOperators;
      const edges = other.edges();
      const next = this.state.concat(other);
      other.dispose();
      this.state.dispose();
      this.state = next;

      // Place the new qubits to the right of the current ones, tops aligned.
      const ps = extras.positions ?? defaultPositions(k);
      const minX = Math.min(...ps.map((p) => p.x));
      const minY = Math.min(...ps.map((p) => p.y));
      const at = n ? { x: Math.max(...this.positions.map((p) => p.x)) + 2 * OFFSET, y: Math.min(...this.positions.map((p) => p.y)) } : { x: 0, y: 0 };
      this.positions.push(...ps.map((p) => ({ x: p.x - minX + at.x, y: p.y - minY + at.y })));

      // Styles: reuse one with the same id and look, otherwise add it under a new id.
      const styleMap = new Map<string, string>();
      for (const st of extras.styles ?? []) {
        const same = this.styles.find((s) => s.id === st.id && sameStyles([s], [{ ...st, id: s.id }]));
        if (same) styleMap.set(st.id, same.id);
        else {
          const id = this.styles.some((s) => s.id === st.id) ? newStyleId(this.styles) : st.id;
          let styleName = st.name;
          for (let m = 2; this.styles.some((s) => s.name === styleName); m++) styleName = `${st.name} ${m}`;
          this.styles.push({ ...st, id, name: styleName });
          styleMap.set(st.id, id);
        }
      }
      const styleOf = extras.styleOf ?? [];
      const labelOf = extras.labelOf ?? [];
      for (let i = 0; i < k; i++) {
        this.styleOf.push(styleOf[i] != null ? (styleMap.get(styleOf[i]!) ?? null) : null);
        this.labelOf.push(labelOf[i] ?? null);
      }

      // Groups: the file's own under new ids, or one group for all its qubits.
      const groupMap = new Map<string, string>();
      const theirs = extras.groups ?? [];
      const groupOf = extras.groupOf ?? [];
      const grouped = theirs.length > 0 && groupOf.some((g) => g != null);
      for (const g of grouped ? theirs : [{ id: "", name: cleanGroupName(name) || "Imported", color: "" }]) {
        const id = newGroupId(this.groups);
        const taken = !g.color || this.groups.some((x) => x.color === g.color);
        this.groups.push({ id, name: newGroupName(this.groups, g.name), color: taken ? nextGroupColor(this.groups) : g.color });
        groupMap.set(g.id, id);
      }
      for (let i = 0; i < k; i++) {
        const g = grouped ? groupOf[i] : "";
        this.groupOf.push(g != null ? (groupMap.get(g) ?? null) : null);
      }

      this.log.push(...vops.map((vop, i) => `ADD_NODE[${vop}] ${n + i}`), ...edges.map(([u, v]) => `ADD_EDGE ${n + u} ${n + v}`));
      return `Imported ${k} qubit${k === 1 ? "" : "s"} as ${fmt([n, n + k - 1])}`;
    });
  }

  reset(): Result {
    return this.load(new ClusterState(), { positions: [] }, [], "Reset");
  }

  /**
   * Node-link JSON (readable by the Python app) with positions added to each
   * node. Styles, labels and groups are written only once used: each node's
   * style id, label and group id go in its data, the style and group
   * definitions in the graph attrs.
   */
  toJSON() {
    const json = this.state.toJSON();
    json.nodes.forEach((n, i) => {
      const d = n.data as Record<string, unknown>;
      d.position = this.positions[i];
      if (this.styleOf[i] != null) d.style = this.styleOf[i];
      if (this.labelOf[i] != null) d.label = this.labelOf[i];
      if (this.groupOf[i] != null) d.group = this.groupOf[i];
    });
    const attrs: { styles?: QubitStyle[]; groups?: QubitGroup[] } = {};
    const used = this.styleOf.some((s) => s != null) || this.labelOf.some((l) => l != null);
    if (used || !sameStyles(this.styles, starterStyles())) attrs.styles = cloneStyles(this.styles);
    if (this.groups.length) attrs.groups = cloneGroups(this.groups);
    if (Object.keys(attrs).length) (json as { attrs: unknown }).attrs = attrs;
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

  /**
   * A Python script that builds the current state with the `graphsim`
   * package (`pip install graphstatesim`) and prints its VOPs, adjacency
   * list and stabilizers. It rebuilds the state itself, not the move log:
   * every qubit is put in |+>, the edges are added, then each VOP is
   * applied, so `vop_list()` and `adjacency_list()` match this app exactly.
   */
  toPython() {
    const s = this.state;
    const n = s.numNodes;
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
      s.edges().map(([u, v]) => `(${u}, ${v})`),
      "[",
      "]",
    );
    const vops = wrap(
      s.vertexOperators.flatMap((vop, q) => (vop === "IA" ? [] : [`${q}: "${vop}"`])),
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
    ].join("\n");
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

  // ------------------------------------------------------------ groups

  groupById(id: string | null | undefined): QubitGroup | undefined {
    return id == null ? undefined : this.groups.find((g) => g.id === id);
  }

  /** Qubits in group `id`. */
  qubitsInGroup(id: string): number[] {
    return this.groupOf.flatMap((g, i) => (g === id ? [i] : []));
  }

  /**
   * Put `qubits` in a new group, taking them out of any group they were in.
   * `id` in the result is the new group's id. Undoable, not in the move log.
   */
  group(qubits: number[], name?: string): Result & { id?: string } {
    const qs = this.validQubits(qubits);
    if (!qs.length) return { ok: false, message: "Select one or more qubits first" };
    const id = newGroupId(this.groups);
    const r = this.transaction(() => {
      const g = { id, name: newGroupName(this.groups, name), color: nextGroupColor(this.groups) };
      this.groups.push(g);
      for (const q of qs) this.groupOf[q] = id;
      return `Grouped ${fmt(qs)} as ${g.name}`;
    });
    return r.ok ? { ...r, id } : r;
  }

  /** Move `qubits` into group `id`. */
  addToGroup(qubits: number[], id: string): Result {
    const g = this.groupById(id);
    if (!g) return { ok: false, message: "Error: no such group" };
    const qs = this.validQubits(qubits);
    if (!qs.length) return { ok: false, message: "Select one or more qubits first" };
    return this.transaction(() => {
      for (const q of qs) this.groupOf[q] = id;
      return `Added ${fmt(qs)} to ${g.name}`;
    });
  }

  /** Take `qubits` out of their groups. A group left empty is deleted. */
  ungroup(qubits: number[]): Result {
    const qs = this.validQubits(qubits).filter((q) => this.groupOf[q] != null);
    if (!qs.length) return { ok: false, message: "No selected qubit is in a group" };
    return this.transaction(() => {
      for (const q of qs) this.groupOf[q] = null;
      return `Ungrouped ${fmt(qs)}`;
    });
  }

  /** Delete a group; its qubits stay, ungrouped. */
  deleteGroup(id: string): Result {
    const g = this.groupById(id);
    if (!g) return { ok: false, message: "Error: no such group" };
    return this.transaction(() => {
      this.groupOf = this.groupOf.map((x) => (x === id ? null : x));
      return `Ungrouped ${g.name}`;
    });
  }

  /** Rename a group and/or change its colour. Invalid fields are ignored. */
  updateGroup(id: string, fields: { name?: string; color?: string }): Result {
    const i = this.groups.findIndex((g) => g.id === id);
    if (i < 0) return { ok: false, message: "Error: no such group" };
    const patch: Partial<QubitGroup> = {};
    const name = typeof fields.name === "string" ? cleanGroupName(fields.name) : "";
    if (name && name !== this.groups[i].name) patch.name = newGroupName(this.groups.filter((_, j) => j !== i), name);
    if (typeof fields.color === "string" && /^#[0-9a-f]{6}$/i.test(fields.color)) patch.color = fields.color.toLowerCase();
    if (!Object.keys(patch).length) return { ok: false, message: "Nothing to change" };
    return this.transaction(() => {
      this.groups[i] = { ...this.groups[i], ...patch };
      return `Changed group ${this.groups[i].name}`;
    });
  }

  private validQubits(qubits: number[]): number[] {
    const n = this.state.numNodes;
    return [...new Set(qubits)].filter((q) => Number.isInteger(q) && q >= 0 && q < n);
  }

  /** Rewrite the graph and VOPs into reduced or canonical form, keeping the state. */
  private transform(form: "reduced" | "canonical"): Result {
    const s = this.state;
    if (s.numNodes === 0) return { ok: false, message: "The graph is empty" };
    const already = form === "reduced" ? s.isReduced : s.isCanonical;
    if (already) return { ok: true, message: `Already in ${form} form` };
    return this.transaction(() => {
      if (form === "reduced") s.reduce();
      else s.canonicalize();
      this.log.push(form === "reduced" ? "REDUCED_FORM" : "CANONICAL_FORM");
      return `Rewrote the graph in ${form} form (same state)`;
    });
  }

  /** Whether qubit q has a loop (phase ±π/2) in the stabilizer graph as drawn. */
  drawnPhaseQuarter(q: number): boolean {
    try {
      return stabilizerGraph(this.state).nodes[q]?.loop ?? false;
    } catch {
      return false;
    }
  }

  /** Whether a and b are joined in the stabilizer graph as drawn (`drawn`) or in GraphSim's graph. */
  adjacent(a: number, b: number, drawn: boolean): boolean {
    if (!drawn) return this.state.adjacencyList[a]?.includes(b) ?? false;
    try {
      return stabilizerGraph(this.state).edges.some(([u, v]) => (u === a && v === b) || (u === b && v === a));
    } catch {
      return false;
    }
  }

  /**
   * Local complementation rewrites at `qs`, in order, on the stabilizer graph
   * as drawn rather than on GraphSim's stored graph (whose hidden VOPs would
   * make the result depend on how it was stored), and store the drawing of the
   * result. Same state, so the caller's LCR line in the move log replays it.
   */
  private drawnRewrite(qs: number[]) {
    const n = this.state.numNodes;
    const g = stabilizerGraph(this.state);
    const d = ClusterState.fromGraph(n, g.edges, drawnVops(g.nodes));
    try {
      for (const q of qs) d.localComplementationRewrite(q);
      const h = stabilizerGraph(d);
      const next = ClusterState.fromGraph(n, h.edges, drawnVops(h.nodes));
      this.state.dispose();
      this.state = next;
    } finally {
      d.dispose();
    }
  }

  private pivot(sel: number[], selectedEdges: [number, number][], drawn: boolean): Result {
    let edge: [number, number] | undefined;
    if (sel.length === 2) edge = [sel[0], sel[1]];
    else if (sel.length === 0 && selectedEdges.length === 1) edge = selectedEdges[0];
    if (!edge) return { ok: false, message: "Select an edge, or the two qubits at its ends, to pivot on" };
    const [a, b] = edge;
    if (!this.adjacent(a, b, drawn)) return { ok: false, message: `Error: qubits ${a} and ${b} are not joined by an edge` };
    return this.transaction(() => {
      if (drawn) this.drawnRewrite([a, b, a]);
      else for (const q of [a, b, a]) this.state.localComplementationRewrite(q);
      this.log.push(`LCR ${a} ${b} ${a}`);
      return `Pivot rewrite on edge ${a}–${b}`;
    });
  }

  /**
   * Add, remove or toggle the edge a–b in the stabilizer graph as drawn, so
   * every node keeps its loop, sign and colour. The drawing stands for
   * (⊗ H^h S^l Z^z) CZ(edges) |+...+>, so this is CZ conjugated by the two
   * decorations: undo them on a and b, apply CZ, redo them. Those gates go in
   * the move log, so it still rebuilds the state.
   */
  private drawnEdge(a: number, b: number, action: "add" | "remove" | "toggle") {
    const s = this.state;
    let g;
    try {
      g = stabilizerGraph(s);
    } catch {
      // No drawing for this state: fall back to the stored graph.
      s[edgeMethod(action)](a, b);
      this.log.push(`${edgeLogName(action)} ${a} ${b}`);
      return;
    }
    const has = g.edges.some(([u, v]) => (u === a && v === b) || (u === b && v === a));
    if ((action === "add" && has) || (action === "remove" && !has)) return;
    const undo: [string, number][] = [];
    const redo: [string, number][] = [];
    for (const q of [a, b]) {
      const n = g.nodes[q];
      // C = H^h S^l Z^z (Z first). C† applies H, then S†, then Z.
      if (n.hollow) undo.push(["H", q]);
      if (n.loop) undo.push(["S_DAG", q]);
      if (n.negative) undo.push(["Z", q]);
      if (n.negative) redo.push(["Z", q]);
      if (n.loop) redo.push(["S", q]);
      if (n.hollow) redo.push(["H", q]);
    }
    // Store the drawing itself, edge toggled, so the stored graph is the drawn
    // one from here on. Otherwise a state that needs local complementations
    // to draw could be redrawn as another (equivalent) graph after the edit.
    // Same state as applying the logged gates below, up to a global phase.
    const edges = g.edges.filter(([u, v]) => !((u === a && v === b) || (u === b && v === a)));
    if (!has) edges.push([a, b]);
    const vops = drawnVops(g.nodes);
    this.state = ClusterState.fromGraph(s.numNodes, edges, vops);
    s.dispose();
    for (const [gate, q] of undo) this.log.push(`${gate} ${q}`);
    this.log.push(`CZ ${a} ${b}`);
    for (const [gate, q] of redo) this.log.push(`${gate} ${q}`);
  }

  /**
   * Apply an operation to the selected qubits, in selection order. With no
   * qubits selected, edge operations use `selectedEdges` instead.
   */
  apply(op: Operation, selected: number[], selectedEdges: [number, number][] = []): Result {
    if (op.kind === "transform") return this.transform(op.form);
    const sel = [...new Set(selected)];
    const n = this.state.numNodes;
    if (sel.some((q) => q < 0 || q >= n)) return { ok: false, message: "Error: selection is out of date" };

    if (op.kind === "pivot") return this.pivot(sel, selectedEdges, !!op.drawn);
    if (op.kind === "edges" && sel.length === 0 && selectedEdges.length > 0) {
      return this.transaction(() => {
        const method = edgeMethod(op.action);
        for (const [a, b] of selectedEdges) {
          if (op.drawn) this.drawnEdge(a, b, op.action);
          else {
            this.state[method](a, b);
            this.log.push(`${edgeLogName(op.action)} ${a} ${b}`);
          }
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
          if (op.gate === "LCR" && op.drawn) {
            for (const q of sel) {
              if (!this.drawnPhaseQuarter(q))
                throw new Error(`LC rewrite at ${q} would not change the stabilizer graph: it needs a node with phase ±π/2 (use Pivot rewrite on an edge instead)`);
              this.drawnRewrite([q]);
            }
          } else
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
          if (op.drawn) {
            for (let i = 0; i < sel.length; i++) for (let j = i + 1; j < sel.length; j++) this.drawnEdge(sel[i], sel[j], op.action);
          } else {
            for (let i = 0; i < sel.length; i++) for (let j = i + 1; j < sel.length; j++) s[method](sel[i], sel[j]);
            this.log.push(`${edgeLogName(op.action)} ${list}`);
          }
          return `${edgeVerb(op.action)} edges among ${fmt(sel)}`;
        });

      case "addNode":
        return this.transaction(() => {
          const idx = s.addNode();
          if (!op.drawn) for (const q of sel) s.addEdge(idx, q);
          this.positions.push(sel.length ? offsetFrom(sel.map((q) => this.positions[q])) : freeSpot(this.positions));
          this.styleOf.push(null);
          this.labelOf.push(null);
          this.groupOf.push(null);
          this.log.push(`ADD_NODE ${idx}`);
          if (op.drawn) for (const q of sel) this.drawnEdge(idx, q, "add");
          else for (const q of sel) this.log.push(`ADD_EDGE ${idx} ${q}`);
          return sel.length ? `Added node ${idx} connected to ${fmt(sel)}` : `Added node ${idx}`;
        });

      case "removeNodes":
        return this.transaction(() => {
          s.removeNode(sel);
          const drop = new Set(sel);
          this.positions = this.positions.filter((_, i) => !drop.has(i));
          this.styleOf = this.styleOf.filter((_, i) => !drop.has(i));
          this.labelOf = this.labelOf.filter((_, i) => !drop.has(i));
          this.groupOf = this.groupOf.filter((_, i) => !drop.has(i));
          this.log.push(`REMOVE_NODE ${list}`);
          return `Removed ${fmt(sel)}`;
        });

      case "duplicate":
        return this.transaction(() => {
          const ordered = [...sel].sort((a, b) => a - b);
          const next = s.duplicate(ordered);
          s.dispose();
          this.state = next;
          // Copies of a group's qubits make a new group of their own.
          const copyOf = new Map<string, string>();
          for (const q of ordered) {
            const g = this.groupById(this.groupOf[q]);
            if (g && !copyOf.has(g.id)) {
              const id = newGroupId(this.groups);
              this.groups.push({ id, name: newGroupName(this.groups, `${g.name} copy`), color: g.color });
              copyOf.set(g.id, id);
            }
          }
          for (const q of ordered) {
            const p = this.positions[q];
            this.positions.push({ x: p.x + OFFSET, y: p.y + OFFSET });
            this.styleOf.push(this.styleOf[q] ?? null);
            this.labelOf.push(this.labelOf[q] ?? null);
            this.groupOf.push(copyOf.get(this.groupOf[q] ?? "") ?? null);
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

/** The VOPs that draw as these nodes, with no X part. */
function drawnVops(nodes: { hollow: boolean; loop: boolean; negative: boolean }[]): string[] {
  return nodes.map((n) => VOP_OF_DECORATION[`${+n.hollow}${+n.loop}${+n.negative}`]);
}

/** VOP name for H^h S^l Z^z (no X part), keyed "hlz". */
const VOP_OF_DECORATION: Record<string, string> = Object.fromEntries(
  Object.entries(DECORATIONS)
    .filter(([, d]) => !d.x)
    .map(([name, d]) => [`${+d.hollow}${+d.loop}${+d.z}`, name]),
);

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

/** Positions, styles, labels and groups stored in our JSON export, if present. */
function extrasFromJSON(data: any, n: number): Extras {
  const positions = positionsFromJSON(data, n);
  const styles = parseStyles(data?.attrs?.styles) ?? undefined;
  const groups = parseGroups(data?.attrs?.groups) ?? undefined;
  if (!Array.isArray(data?.nodes) || data.nodes.length !== n) return { positions, styles };
  const ids = new Set((styles ?? starterStyles()).map((s) => s.id));
  const styleOf = data.nodes.map((nd: any) => {
    const id = nd?.data?.style;
    return typeof id === "string" && ids.has(id) ? id : null;
  });
  const labelOf = data.nodes.map((nd: any) => {
    const l = nd?.data?.label;
    return typeof l === "string" && cleanLabel(l) ? cleanLabel(l) : null;
  });
  const groupIds = new Set((groups ?? []).map((g) => g.id));
  const groupOf = data.nodes.map((nd: any) => {
    const id = nd?.data?.group;
    return typeof id === "string" && groupIds.has(id) ? id : null;
  });
  return { positions, styles, styleOf, labelOf, groups, groupOf };
}
