// Editing session for the 2D app: the quantum state, node positions, named
// qubit styles and labels, the move log, and undo/redo. No DOM code here, so it can be unit tested.

import {
  ClusterState,
  type Basis,
  type Force,
} from "../core/clusterState";
import { CLIFFORDS } from "../core/clifford";
import { describeFusion, formatFusion } from "../core/fusion";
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
import { DECORATIONS, stabilizerGraph, type StabilizerGraph } from "../core/stabilizerGraph";
import { runSteps, stepCircuit, type ShotNoise, type SteppedCircuit } from "../core/stimCircuit";
import { codeInfo, encoderCircuit, lcCompare, type CodeInfo, type LcComparison } from "../core/graphCode";
import { analyze, Decoder, type LossAnalysis, type LossBasis, type LossDecoding } from "../core/lossDecoding";
import { SPACING } from "./layouts";
import { pythonScript, QUBIT_MARKS, sessionJSON, type Operation, type Position, type QubitMark, type Result } from "./sessionData";
import { csvTable, stateTable, type StateFormat } from "./stateTable";

export { SINGLE_GATES, type Operation, type Position, type Result, type SingleGate } from "./sessionData";
import { cleanGroupName, cloneGroups, newGroupId, newGroupName, nextGroupColor, parseGroups, type QubitGroup } from "./qubitGroups";

/** The noise part of a step's result, as plain data for the page. */
const shotNoise = ({ erased, flipped, frame, lost, noise }: ShotNoise): ShotNoise => ({ erased, flipped, frame, lost, noise });

interface Snapshot {
  state: ClusterState;
  positions: Position[];
  styles: QubitStyle[];
  styleOf: (string | null)[];
  labelOf: (string | null)[];
  markOf: (QubitMark | null)[];
  groups: QubitGroup[];
  groupOf: (string | null)[];
  log: string[];
  codeInput: number | null;
  codeGroup: string | null;
}

/** A decoding being stepped through on the graph (the Loss tab). */
interface LossRun {
  decoder: Decoder;
  /** The state when the run started, for replaying a branch. */
  start: ClusterState;
  /** Whether each attempt's qubit was there. */
  outcomes: boolean[];
  /** The result bit of each successful Pauli measurement (-1 for an arbitrary-basis target). */
  results: number[];
}

/** A loss run as the page sees it. */
export interface LossRunView {
  basis: LossBasis;
  /** The code qubits, in the decoder's column order. */
  qubits: number[];
  transmission: number[] | null;
  outcomes: boolean[];
  results: number[];
  decoding: LossDecoding;
  /** Pauli bases, after success: the logical measurement's value as a bit (0 for +1). */
  logicalOutcome: number | null;
}

/** What can be read back from a JSON export besides the state. */
interface Extras {
  positions?: Position[];
  styles?: QubitStyle[];
  styleOf?: (string | null)[];
  labelOf?: (string | null)[];
  markOf?: (QubitMark | null)[];
  groups?: QubitGroup[];
  groupOf?: (string | null)[];
}

const MAX_HISTORY = 100;
const OFFSET = 50;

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
  /** What a lost fusion did to qubit i (see QubitMark), or null. */
  markOf: (QubitMark | null)[];
  /** Groups of qubits, drawn as boxes. Only groups with members are kept. */
  groups: QubitGroup[] = [];
  /** groupOf[i] is the id of qubit i's group, or null. */
  groupOf: (string | null)[];
  log: string[];
  /** The input vertex (progenitor qubit) of the graph code the Code tab reads, or null. */
  codeInput: number | null = null;
  /**
   * The group whose qubits make up the code (the graph they induce: edges to
   * other qubits are left out), with codeInput one of them. Both null, or
   * both set.
   */
  codeGroup: string | null = null;

  /** The code's qubits (sorted, the input among them), or null with no code. */
  get codeQubits(): number[] | null {
    const id = this.codeGroup;
    return id === null ? null : this.groupOf.flatMap((g, q) => (g === id ? [q] : []));
  }
  /** The Loss tab's decoding in progress, or null. Any other edit ends it. */
  private lossRunState: LossRun | null = null;
  /**
   * Or two groups (ids) to compare in the LC tab: the graph group A induces
   * against group B's, the i-th qubit of A (by number) matched with the i-th
   * of B. Steps act on A's qubits.
   */
  lcGroups: [string, string] | null = null;
  /**
   * The state is a step of a Stim circuit, shown by circuitStep. Any edit,
   * undo, redo or load clears it.
   */
  stepping = false;
  private circuitCache: { key: string; circuit: SteppedCircuit } | null = null;
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];

  constructor(state = new ClusterState(), positions?: Position[], log: string[] = []) {
    this.state = state;
    this.positions = positions ?? defaultPositions(state.numNodes);
    this.styleOf = Array(state.numNodes).fill(null);
    this.labelOf = Array(state.numNodes).fill(null);
    this.markOf = Array(state.numNodes).fill(null);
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
      markOf: [...this.markOf],
      groups: cloneGroups(this.groups),
      groupOf: [...this.groupOf],
      log: [...this.log],
      codeInput: this.codeInput,
      codeGroup: this.codeGroup,
    };
  }

  private restore(s: Snapshot) {
    this.state.dispose();
    this.state = s.state;
    this.positions = s.positions;
    this.styles = s.styles;
    this.styleOf = s.styleOf;
    this.labelOf = s.labelOf;
    this.markOf = s.markOf;
    this.groups = s.groups;
    this.groupOf = s.groupOf;
    this.log = s.log;
    this.codeInput = s.codeInput;
    this.codeGroup = s.codeGroup;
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

  /**
   * A transaction that changes the state or its graph. Noise marks from an
   * earlier lost fusion end here: gates spread the noise to other qubits and
   * rewrites move it, so the halo and flipNoise would be wrong afterwards.
   */
  private stateChange(change: () => string): Result {
    return this.transaction(() => {
      this.markOf = this.markOf.map((m) => (m === "lost" ? m : null));
      return change();
    });
  }

  /** Forget the undo and redo steps (after restoring a state that has none). */
  clearHistory() {
    Session.drop(this.undoStack);
    Session.drop(this.redoStack);
  }

  undo(): Result {
    this.stepping = false;
    this.endLossRun();
    const s = this.undoStack.pop();
    if (!s) return { ok: false, message: "Nothing to undo" };
    this.redoStack.push(this.snapshot());
    this.restore(s);
    return { ok: true, message: "Undone" };
  }

  redo(): Result {
    this.stepping = false;
    this.endLossRun();
    const s = this.redoStack.pop();
    if (!s) return { ok: false, message: "Nothing to redo" };
    this.undoStack.push(this.snapshot());
    this.restore(s);
    return { ok: true, message: "Redone" };
  }

  /**
   * Keep styleOf, labelOf, markOf and groupOf one entry per qubit, whatever an
   * operation did, and drop groups left with no members.
   */
  private syncQubitArrays() {
    const n = this.state.numNodes;
    const fit = (a: (string | null)[]) => (a.length > n ? a.slice(0, n) : [...a, ...Array<null>(n - a.length).fill(null)]);
    const ids = new Set(this.styles.map((s) => s.id));
    this.styleOf = fit(this.styleOf).map((id) => (id !== null && ids.has(id) ? id : null));
    this.labelOf = fit(this.labelOf);
    this.markOf = Array.from({ length: n }, (_, i) => this.markOf[i] ?? null);
    const groupIds = new Set(this.groups.map((g) => g.id));
    this.groupOf = fit(this.groupOf).map((id) => (id !== null && groupIds.has(id) ? id : null));
    const used = new Set(this.groupOf);
    this.groups = this.groups.filter((g) => used.has(g.id));
    // The code follows its group: gone with it, and a new input if the old one left it.
    const members = this.codeQubits;
    if (!members?.length) {
      this.codeGroup = null;
      this.codeInput = null;
    } else if (this.codeInput === null || !members.includes(this.codeInput)) this.codeInput = members[0];
  }

  /** Moving nodes is not an undo step (matches dragging in the Python app). */
  setPosition(qubit: number, pos: Position) {
    if (qubit >= 0 && qubit < this.positions.length) this.positions[qubit] = { x: pos.x, y: pos.y };
  }

  /** Replace everything with a new state (undoable). */
  load(state: ClusterState, extras: Extras = {}, log?: string[], message = "Loaded graph"): Result {
    this.stepping = false;
    this.endLossRun();
    return this.transaction(() => {
      this.state.dispose();
      this.state = state;
      this.positions = extras.positions ?? defaultPositions(state.numNodes);
      this.styles = extras.styles ? cloneStyles(extras.styles) : starterStyles();
      this.styleOf = extras.styleOf ? [...extras.styleOf] : [];
      this.labelOf = extras.labelOf ? [...extras.labelOf] : [];
      this.markOf = extras.markOf ? [...extras.markOf] : [];
      this.groups = extras.groups ? cloneGroups(extras.groups) : [];
      this.groupOf = extras.groupOf ? [...extras.groupOf] : [];
      this.log = log ?? [];
      this.codeInput = null;
      this.codeGroup = null;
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

  // ---------------------------------------------------------- Stim circuits

  /** A Stim circuit split into steps (see stimCircuit.ts). Throws if it isn't valid. */
  parseCircuit(text: string, noise = true): SteppedCircuit {
    const key = `${noise ? 1 : 0}${text}`;
    if (this.circuitCache?.key !== key) this.circuitCache = { key, circuit: stepCircuit(text, { noise }) };
    return this.circuitCache.circuit;
  }

  /**
   * Show the state after `count` steps of one shot (`seed`) of a Stim circuit.
   * "show" replaces the state without an undo step, when it is already
   * showing this circuit. Otherwise it is one undoable load: "import" places
   * the qubits by QUBIT_COORDS, "resume" keeps the drawing if the qubit count
   * still matches.
   */
  circuitStep(
    text: string,
    noise: boolean,
    count: number,
    seed: number,
    mode: "show" | "resume" | "import",
  ): Result & { measurements?: number[]; shot?: ShotNoise } {
    this.endLossRun();
    let circuit: SteppedCircuit;
    let shot: ReturnType<typeof runSteps>;
    try {
      circuit = this.parseCircuit(text, noise);
      shot = runSteps(circuit, count, seed);
    } catch (e) {
      return { ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` };
    }
    const same = this.state.numNodes === shot.state.numNodes;
    if (mode === "show" && this.stepping && same) {
      this.showState(shot.state);
      return { ok: true, message: "Step", measurements: shot.measurements, shot: shotNoise(shot) };
    }
    const extras: Extras =
      mode !== "import" && same
        ? { positions: this.positions.map((p) => ({ ...p })), styles: this.styles, styleOf: this.styleOf, labelOf: this.labelOf, groups: this.groups, groupOf: this.groupOf }
        : { positions: coordPositions(circuit) };
    const r = this.load(shot.state, extras, [], mode === "import" ? "Imported Stim circuit" : "Back to the circuit");
    if (r.ok) this.stepping = true;
    return { ...r, measurements: shot.measurements, shot: shotNoise(shot) };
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
    this.stepping = false;
    this.endLossRun();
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
        this.markOf.push(extras.markOf?.[i] ?? null);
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
    return sessionJSON({ ...this, vops: this.state.vertexOperators, edges: this.state.edges() });
  }

  /**
   * The State tab's table as CSV (RFC 4180, CRLF line ends): one row per
   * qubit, with the columns of the given format (see stateTable). Every format
   * but "vop" needs the state's stabilizer graph. Unlike the tab, every qubit
   * is written.
   */
  toCSV(format: StateFormat = "vop", drawing: StabilizerGraph | null = null) {
    const { vertexOperators: vops, adjacencyList: adjacency, stabilizers } = this.state;
    return csvTable(stateTable(format, { vops, adjacency, stabilizers }, drawing));
  }

  /**
   * A Python script that builds the current state with the `graphsim`
   * package (`pip install graphstatesim`) and prints its VOPs, adjacency
   * list and stabilizers. It rebuilds the state itself, not the move log:
   * every qubit is put in |+>, the edges are added, then each VOP is
   * applied, so `vop_list()` and `adjacency_list()` match this app exactly.
   */
  toPython() {
    return pythonScript(this.state.vertexOperators, this.state.edges(), this.codeInput, this.codeQubits);
  }

  // ------------------------------------------------------------ graph codes and LC

  /**
   * Make `qubit` the code's input. The qubit must be in a group: if that is
   * not the code's group, its group becomes the code (renamed "Code i").
   * Null clears the code. An undo step.
   */
  setCodeInput(qubit: number | null): Result {
    if (qubit === null) {
      if (this.codeGroup === null) return { ok: false, message: "No code is set" };
      this.endLossRun();
      return this.transaction(() => {
        this.codeGroup = null;
        this.codeInput = null;
        return "Cleared the code";
      });
    }
    if (!Number.isInteger(qubit) || qubit < 0 || qubit >= this.state.numNodes) return { ok: false, message: "Error: selection is out of date" };
    const id = this.groupOf[qubit];
    if (!id) return { ok: false, message: `Qubit ${qubit} is not in a group: group the code's qubits first` };
    if (id !== this.codeGroup) return this.setCodeGroup(id, qubit);
    if (qubit === this.codeInput) return { ok: false, message: `Qubit ${qubit} is already the input` };
    this.endLossRun();
    return this.transaction(() => {
      this.codeInput = qubit;
      return `Qubit ${qubit} is the code's input`;
    });
  }

  /**
   * Make group `id` the code, with `input` among its qubits as the input
   * (default: the group's first qubit). The group is renamed "Code i" unless
   * its name already has that form. An undo step.
   */
  setCodeGroup(id: string, input?: number): Result {
    const gi = this.groups.findIndex((x) => x.id === id);
    if (gi < 0) return { ok: false, message: "Error: no such group" };
    const g = this.groups[gi];
    const members = this.groupOf.flatMap((x, q) => (x === id ? [q] : []));
    if (members.length < 2) return { ok: false, message: `Group ${g.name} needs at least two qubits: the input and a code qubit` };
    const inp = input ?? members[0];
    if (!members.includes(inp)) return { ok: false, message: `Qubit ${inp} is not in group ${g.name}` };
    if (id === this.codeGroup && inp === this.codeInput) return { ok: false, message: `Group ${g.name} is already the code` };
    this.endLossRun();
    return this.transaction(() => {
      if (!/^Code \d+$/.test(g.name)) {
        const taken = new Set(this.groups.map((x) => x.name));
        let i = 1;
        while (taken.has(`Code ${i}`)) i++;
        this.groups[gi] = { ...g, name: `Code ${i}` };
      }
      this.codeGroup = id;
      this.codeInput = inp;
      return `The code is group ${this.groups[gi].name}, with qubit ${inp} as its input`;
    });
  }

  /**
   * The state the code is read from: the graph the code group's qubits
   * induce (renumbered; `map` takes its labels back). Call dispose() when done.
   */
  private codeScope(): { state: ClusterState; input: number; map: number[]; dispose: () => void } {
    const qs = this.codeQubits;
    if (this.codeInput === null || !qs) throw new Error("No code: right-click a qubit in a group and choose Set as code input");
    const sub = this.state.subgraph(qs);
    return { state: sub, input: qs.indexOf(this.codeInput), map: qs, dispose: () => sub.dispose() };
  }

  /** Edges from the code group to other qubits (left out of the code). */
  private edgesLeavingCode(): number {
    const inside = new Set(this.codeQubits ?? []);
    return this.state.edges().filter(([u, v]) => inside.has(u) !== inside.has(v)).length;
  }

  /** The code with input codeInput, or why there is none. Qubit numbers are the graph's. */
  codeInfo(): { info: CodeInfo | null; error?: string; scope?: number[] | null; leaving?: number } {
    if (this.codeInput === null) return { info: null };
    const scope = this.codeScope();
    try {
      const info = codeInfo(scope.state, scope.input);
      const map = scope.map;
      info.input = map[info.input];
      info.qubits = info.qubits.map((q) => map[q]);
      return { info, scope: this.codeQubits, leaving: this.edgesLeavingCode() };
    } catch (e) {
      return { info: null, error: e instanceof Error ? e.message : String(e), scope: this.codeQubits };
    } finally {
      scope.dispose();
    }
  }

  /**
   * The code's encoder circuit as Stim text (throws without a valid code).
   * A code of chosen qubits is numbered 0, 1, ... in their order.
   */
  encoderCircuit(): string {
    const scope = this.codeScope();
    try {
      return encoderCircuit(scope.state, scope.input);
    } finally {
      scope.dispose();
    }
  }

  /** Compare group `a` with group `b` in the LC tab. Not an undo step. */
  setLcGroups(a: string, b: string): Result {
    const name = (id: string) => this.groups.find((g) => g.id === id)?.name;
    if (!name(a) || !name(b)) return { ok: false, message: "Error: no such group" };
    if (a === b) return { ok: false, message: "Pick two different groups" };
    this.lcGroups = [a, b];
    return { ok: true, message: `Comparing group ${name(a)} with group ${name(b)}` };
  }

  private groupMembers(id: string): number[] {
    return this.groupOf.flatMap((g, q) => (g === id ? [q] : []));
  }

  /**
   * Group A against group B, or null with no groups picked. `cliffords` has
   * an entry for every qubit (identity outside A) and `sequence` is in the
   * graph's numbers.
   */
  lcCompare(): (LcComparison & { error?: string }) | null {
    if (!this.lcGroups) return null;
    const none = { sameSize: false, equivalent: false, cliffords: null, sequence: null };
    const [a, b] = this.lcGroups.map((id) => this.groupMembers(id));
    if (!a.length || !b.length) return { ...none, error: "A group to compare is gone or empty." };
    if (a.length !== b.length) return { ...none, error: `The groups have different sizes (${a.length} and ${b.length} qubits).` };
    const inA = new Set(a);
    if (this.state.edges().some(([u, v]) => inA.has(u) !== inA.has(v)))
      return { ...none, sameSize: true, error: "Group A has edges to other qubits: make it a graph of its own, so local complementations on it stay inside it." };
    const subA = this.state.subgraph(a);
    const subB = this.state.subgraph(b);
    try {
      const c = lcCompare(subA, subB);
      if (!c.cliffords || !c.sequence) return c;
      const cliffords = Array<string>(this.state.numNodes).fill("IA");
      c.cliffords.forEach((o, i) => (cliffords[a[i]] = o));
      return { ...c, cliffords, sequence: c.sequence.map((i) => a[i]) };
    } finally {
      subA.dispose();
      subB.dispose();
    }
  }

  /**
   * Turn group A into group B: first the local Cliffords that give A's
   * qubits B's VOPs (logged as VOP[name] lines), then the local
   * complementations that give A B's edges (LC lines; each changes only the
   * edges, a local Clifford on the qubit and its neighbours). With `oneStep`,
   * only the next of those: all the local Cliffords, or one local
   * complementation.
   */
  applyLcOperation(oneStep = false): Result {
    this.stepping = false;
    const cmp = this.lcCompare();
    if (!cmp) return { ok: false, message: "Pick two groups to compare first" };
    if (cmp.error) return { ok: false, message: cmp.error };
    if (!cmp.equivalent || !cmp.sequence || !cmp.cliffords) return { ok: false, message: "The groups are not LC-equivalent" };
    const moved = cmp.cliffords.flatMap((name, q) => (name === "IA" ? [] : [{ q, name }]));
    const full = cmp.sequence;
    const sequence = oneStep && moved.length ? [] : oneStep ? full.slice(0, 1) : full;
    return this.stateChange(() => {
      const byName = new Map<string, number[]>();
      for (const { q, name } of moved) {
        this.state.applyVOP(q, name);
        byName.set(name, [...(byName.get(name) ?? []), q]);
      }
      for (const [name, qs] of byName) this.log.push(`VOP[${name}] ${qs.join(" ")}`);
      for (const v of sequence) {
        this.state.localComplementation(v);
        this.log.push(`LC ${v}`);
      }
      const parts = [
        moved.length ? `local Cliffords on ${moved.length} qubit${moved.length === 1 ? "" : "s"}` : "",
        sequence.length ? `local complementation at ${sequence.join(", ")}` : "",
      ].filter(Boolean);
      if (!parts.length) return "Group A already holds group B's state";
      const done = sequence.length === full.length;
      return `Applied ${parts.join(", then ")}${done ? ": group A now matches group B" : ""}`;
    });
  }

  // ------------------------------------------------------------ loss decoding

  private endLossRun() {
    if (!this.lossRunState) return;
    this.lossRunState.decoder.dispose();
    this.lossRunState.start.dispose();
    this.lossRunState = null;
  }

  private decoderFor(basis: LossBasis, transmission: number[] | null): Decoder {
    const scope = this.codeScope();
    try {
      return Decoder.create(scope.state, scope.input, basis, transmission, scope.map);
    } finally {
      scope.dispose();
    }
  }

  /**
   * Monte Carlo analysis of the code's loss tolerance (see lossDecoding.analyze).
   * `transmission` has one value per code qubit.
   */
  lossAnalyze(basis: LossBasis, transmission: number[], shots: number, seed: number): LossAnalysis {
    const scope = this.codeScope();
    try {
      return analyze(scope.state, scope.input, basis, transmission, shots, seed);
    } finally {
      scope.dispose();
    }
  }

  /** The decoding in progress, as plain data, or null. */
  get lossRun(): LossRunView | null {
    const r = this.lossRunState;
    if (!r) return null;
    const decoding = r.decoder.decode(r.outcomes);
    const pauli = r.decoder.basis !== "arbitrary";
    return {
      basis: r.decoder.basis,
      qubits: r.decoder.qubits,
      transmission: r.decoder.transmission,
      outcomes: [...r.outcomes],
      results: [...r.results],
      decoding,
      logicalOutcome: pauli && decoding.finished && decoding.success ? r.decoder.logicalOutcome(r.outcomes, r.results.filter((b) => b >= 0)) : null,
    };
  }

  /**
   * Start stepping through a decoding on the graph: the decoder is built from
   * the code as it is now, and kept while the qubits are measured.
   */
  lossStart(basis: LossBasis, transmission: number[] | null = null): Result {
    this.stepping = false;
    this.endLossRun();
    try {
      const decoder = this.decoderFor(basis, transmission);
      this.lossRunState = { decoder, start: this.state.copy(), outcomes: [], results: [] };
    } catch (e) {
      return { ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` };
    }
    const next = this.lossRun!.decoding.next;
    return { ok: true, message: next ? `Decoding started: measure qubit ${next.qubit} in ${next.basis}` : "Decoding started" };
  }

  /** Stop stepping. */
  lossStop(): Result {
    if (!this.lossRunState) return { ok: false, message: "No decoding in progress" };
    this.endLossRun();
    return { ok: true, message: "Stopped decoding" };
  }

  /**
   * The next attempt of the run: its qubit was there (measured in the basis
   * asked for, an undo step that ends the run if undone) or lost (nothing is
   * measured). An arbitrary-basis target is not measured: the decoder only
   * needs to know it is there.
   */
  lossStep(there: boolean): Result {
    const r = this.lossRunState;
    if (!r) return { ok: false, message: "Start a decoding first" };
    const d = r.decoder.decode(r.outcomes);
    if (d.finished || !d.next) return { ok: false, message: "Decoding has finished" };
    const { qubit, basis } = d.next;
    const run = this.lossRunState!;
    this.lossRunState = null; // so transaction's helpers don't see a half-made step
    const result = this.stateChange(() => {
      if (!there) {
        this.log.push(`# LOST ${qubit}`);
        return `Qubit ${qubit} was lost`;
      }
      if (basis === "arbitrary") {
        this.log.push(`# TARGET ${qubit}`);
        return `Qubit ${qubit} is there: the target of the arbitrary-basis measurement`;
      }
      const bit = this.state.measure(qubit, -1, basis as "X" | "Y" | "Z");
      this.log.push(`M${basis} ${qubit}`, `# OUTCOME ${bit}`);
      run.results.push(bit);
      return `Measured qubit ${qubit} in ${basis}: outcome ${bit}`;
    });
    this.lossRunState = run;
    if (!result.ok) return result;
    if (there && basis === "arbitrary") run.results.push(-1);
    run.outcomes.push(there);
    const after = run.decoder.decode(run.outcomes);
    if (after.finished) return { ok: true, message: `${result.message}. Decoding ${after.success ? "succeeded" : "failed"}` };
    return { ok: true, message: `${result.message}. Next: qubit ${after.next!.qubit} in ${after.next!.basis}` };
  }

  /**
   * Go back to the state the run started from and replay the branch of the
   * decision tree given by `outcomes` (measurement results are random). An undo step.
   */
  lossReplay(outcomes: boolean[]): Result {
    const r = this.lossRunState;
    if (!r) return { ok: false, message: "Start a decoding first" };
    const end = r.decoder.decode(outcomes); // throws on outcomes past the end
    const run = r;
    this.lossRunState = null;
    const result = this.stateChange(() => {
      this.state.dispose();
      this.state = run.start.copy();
      run.outcomes = [];
      run.results = [];
      this.log.push(`# REPLAY decoding branch ${outcomes.map((o) => (o ? "T" : "L")).join("") || "(start)"}`);
      for (const there of outcomes) {
        const d = run.decoder.decode(run.outcomes);
        const { qubit, basis } = d.next!;
        if (there && basis !== "arbitrary") {
          const bit = this.state.measure(qubit, -1, basis as "X" | "Y" | "Z");
          this.log.push(`M${basis} ${qubit}`, `# OUTCOME ${bit}`);
          run.results.push(bit);
        } else if (there) run.results.push(-1);
        else this.log.push(`# LOST ${qubit}`);
        run.outcomes.push(there);
      }
      return `Replayed a branch of ${outcomes.length} attempt${outcomes.length === 1 ? "" : "s"}${end.finished ? (end.success ? ": success" : ": failure") : ""}`;
    });
    this.lossRunState = run;
    return result;
  }

  /**
   * Decodings for the decision tree, one per prefix of outcomes: from the run
   * in progress, or else from a decoder for the code as it is now.
   */
  lossTree(basis: LossBasis, transmission: number[] | null, prefixes: boolean[][]): LossDecoding[] {
    if (this.lossRunState) return prefixes.map((p) => this.lossRunState!.decoder.decode(p));
    const dec = this.decoderFor(basis, transmission);
    try {
      return prefixes.map((p) => dec.decode(p));
    } finally {
      dec.dispose();
    }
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
    return this.stateChange(() => {
      if (form === "reduced") s.toReducedForm();
      else s.toCanonicalForm();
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
    return this.stateChange(() => {
      if (drawn) this.drawnRewrite([a, b, a]);
      else for (const q of [a, b, a]) this.state.localComplementationRewrite(q);
      this.log.push(`LCR ${a} ${b} ${a}`);
      return `Pivot rewrite on edge ${a}–${b}`;
    });
  }

  /**
   * Add, remove or toggle the edges a–b in the stabilizer graph as drawn, in
   * order, so every node keeps its loop, sign and colour. The drawing stands
   * for (⊗ H^h S^l Z^z) CZ(edges) |+...+>, so each edge is CZ conjugated by
   * the two decorations: undo them on a and b, apply CZ, redo them. Those
   * gates go in the move log, so it still rebuilds the state.
   *
   * The drawing is computed once: editing edges leaves every node's
   * decoration as it was, so it is the same for each pair.
   */
  private drawnEdges(pairs: [number, number][], action: "add" | "remove" | "toggle") {
    const s = this.state;
    let g;
    try {
      g = stabilizerGraph(s);
    } catch {
      // No drawing for this state: fall back to the stored graph.
      for (const [a, b] of pairs) {
        s[edgeMethod(action)](a, b);
        this.log.push(`${edgeLogName(action)} ${a} ${b}`);
      }
      return;
    }
    const key = (u: number, v: number) => (u < v ? `${u} ${v}` : `${v} ${u}`);
    const edges = new Map(g.edges.map(([u, v]) => [key(u, v), [u, v] as [number, number]]));
    let changed = false;
    for (const [a, b] of pairs) {
      const k = key(a, b);
      const has = edges.has(k);
      if ((action === "add" && has) || (action === "remove" && !has)) continue;
      if (has) edges.delete(k);
      else edges.set(k, [a, b]);
      changed = true;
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
      for (const [gate, q] of undo) this.log.push(`${gate} ${q}`);
      this.log.push(`CZ ${a} ${b}`);
      for (const [gate, q] of redo) this.log.push(`${gate} ${q}`);
    }
    if (!changed) return;
    // Store the drawing itself, edges edited, so the stored graph is the drawn
    // one from here on. Otherwise a state that needs local complementations
    // to draw could be redrawn as another (equivalent) graph after the edit.
    // Same state as applying the logged gates, up to a global phase.
    this.state = ClusterState.fromGraph(s.numNodes, edges.values(), drawnVops(g.nodes));
    s.dispose();
  }

  /**
   * What losing both qubits of a fusion does to the rest, after fusionGate has
   * cut them out of the graph: each puts a Z on all of its neighbours
   * (`lost[i]` is one lost qubit's), or on none, 50/50. That is the state left
   * when a qubit is traced out. The Z acts on the graph state, before the
   * vertex operators, so on a qubit with an H it is an X gate. Marks the
   * qubits, logs the gates and says what happened.
   */
  private loseQubits(pair: [number, number], neighbours: [number[], number[]]): string {
    const noisy = [...new Set(neighbours.flat())].filter((q) => !pair.includes(q)).sort((a, b) => a - b);
    for (const q of pair) this.markOf[q] = "lost";
    for (const q of noisy) this.markOf[q] ??= "noisy";
    this.log.push(`# LOST ${pair.join(" ")}`);
    if (!noisy.length) return "";
    const hit = neighbours.map((ns) => (Math.random() < 0.5 ? ns : []));
    // Two Zs on a shared neighbour cancel.
    const flipped = noisy.filter((q) => hit[0].includes(q) !== hit[1].includes(q));
    for (const q of flipped) this.toggleNoise(q);
    return `, Z noise on neighbours ${fmt(noisy)} (${flipped.length ? `flipped ${fmt(flipped)}` : "none flipped"})`;
  }

  /** Put a Z on qubit q of the graph state, before its vertex operator, as a gate in the log, and update its mark. */
  private toggleNoise(q: number) {
    const vop = this.state.vertexOperators[q];
    const gate = CLIFFORDS.find((c) => c.name === vop)!.conj[2][1] as "X" | "Y" | "Z";
    this.state[gate](q);
    this.log.push(`${gate} ${q}`);
    if (this.markOf[q] !== "lost") this.markOf[q] = this.markOf[q] === "flipped" ? "noisy" : "flipped";
  }

  /**
   * Switch the Z noise a lost fusion left on qubit q on or off. Only this
   * qubit: neighbours of the same lost qubit are flipped on their own. The Z
   * acts on the graph as it is now.
   */
  flipNoise(q: number): Result {
    this.stepping = false;
    this.endLossRun();
    const mark = this.markOf[q];
    if (mark !== "noisy" && mark !== "flipped") return { ok: false, message: `Qubit ${q} has no noise from a lost fusion` };
    return this.transaction(() => {
      this.toggleNoise(q);
      return mark === "noisy" ? `Flipped qubit ${q}` : `Removed the flip on qubit ${q}`;
    });
  }

  /** Remove the lost and noise marks of `qubits`; the state stays as it is. Undoable, not in the move log. */
  clearMarks(qubits: number[]): Result {
    const qs = this.validQubits(qubits).filter((q) => this.markOf[q] !== null);
    if (!qs.length) return { ok: false, message: "No loss marks to clear" };
    return this.transaction(() => {
      for (const q of qs) this.markOf[q] = null;
      return `Cleared the loss marks of ${fmt(qs)}`;
    });
  }

  /**
   * Apply an operation to the selected qubits, in selection order. With no
   * qubits selected, edge operations use `selectedEdges` instead.
   */
  apply(op: Operation, selected: number[], selectedEdges: [number, number][] = []): Result {
    this.stepping = false;
    this.endLossRun();
    if (op.kind === "transform") return this.transform(op.form);
    const sel = [...new Set(selected)];
    const n = this.state.numNodes;
    if (sel.some((q) => q < 0 || q >= n)) return { ok: false, message: "Error: selection is out of date" };

    if (op.kind === "pivot") return this.pivot(sel, selectedEdges, !!op.drawn);
    if (op.kind === "edges" && sel.length === 0 && selectedEdges.length > 0) {
      return this.stateChange(() => {
        const method = edgeMethod(op.action);
        if (op.drawn) this.drawnEdges(selectedEdges, op.action);
        else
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
        return this.stateChange(() => {
          const outcomes = sel.map((q) => s.measure(q, op.force, op.basis));
          this.log.push(`M${op.basis}${op.force === -1 ? "" : `[${op.force}]`} ${list}`);
          this.log.push(`# OUTCOME ${outcomes.join(" ")}`);
          return `Measured ${fmt(sel)} in ${op.basis}: outcomes ${fmt(outcomes)}`;
        });

      case "fusion":
        return this.stateChange(() => {
          const pairs = toPairs(sel, "Fusion");
          // One line per pair, with what happened, so that replaying the log repeats it.
          const done = pairs.map(([a, b]) => {
            const before = op.mode === "loss" ? s.adjacencyList : [];
            const fusion = s.fusionGate(a, b, op.type, op.mode, op.force, op.failure);
            this.log.push(`FUSION_GATE[${formatFusion(fusion)}] ${a} ${b}`);
            const what = describeFusion(fusion, a, b);
            if (fusion.result !== "loss") return what;
            return what + this.loseQubits([a, b], [before[a], before[b]]);
          });
          return `${op.type}: ${done.join("; ")}`;
        });

      case "single":
        return this.stateChange(() => {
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
        return this.stateChange(() => {
          for (const [a, b] of toPairs(sel, op.gate)) s[op.gate](a, b);
          this.log.push(`${op.gate} ${list}`);
          return `Applied ${op.gate} to ${fmt(sel)}`;
        });

      case "edges":
        return this.stateChange(() => {
          if (sel.length < 2) throw new Error("Select at least two qubits");
          const method = edgeMethod(op.action);
          if (op.drawn) {
            const pairs: [number, number][] = [];
            for (let i = 0; i < sel.length; i++) for (let j = i + 1; j < sel.length; j++) pairs.push([sel[i], sel[j]]);
            this.drawnEdges(pairs, op.action);
          } else {
            for (let i = 0; i < sel.length; i++) for (let j = i + 1; j < sel.length; j++) s[method](sel[i], sel[j]);
            this.log.push(`${edgeLogName(op.action)} ${list}`);
          }
          return `${edgeVerb(op.action)} edges among ${fmt(sel)}`;
        });

      case "addNode":
        return this.stateChange(() => {
          const idx = s.addNode();
          if (!op.drawn) for (const q of sel) s.addEdge(idx, q);
          this.positions.push(sel.length ? offsetFrom(sel.map((q) => this.positions[q])) : freeSpot(this.positions));
          this.styleOf.push(null);
          this.labelOf.push(null);
          this.markOf.push(null);
          this.groupOf.push(null);
          this.log.push(`ADD_NODE ${idx}`);
          if (op.drawn) this.drawnEdges(sel.map((q) => [idx, q]), "add");
          else for (const q of sel) this.log.push(`ADD_EDGE ${idx} ${q}`);
          return sel.length ? `Added node ${idx} connected to ${fmt(sel)}` : `Added node ${idx}`;
        });

      case "removeNodes":
        return this.stateChange(() => {
          s.removeNode(sel);
          const drop = new Set(sel);
          this.positions = this.positions.filter((_, i) => !drop.has(i));
          this.styleOf = this.styleOf.filter((_, i) => !drop.has(i));
          this.labelOf = this.labelOf.filter((_, i) => !drop.has(i));
          this.markOf = this.markOf.filter((_, i) => !drop.has(i));
          this.groupOf = this.groupOf.filter((_, i) => !drop.has(i));
          if (this.codeInput !== null) this.codeInput = drop.has(this.codeInput) ? null : this.codeInput - sel.filter((q) => q < this.codeInput!).length;
          this.log.push(`REMOVE_NODE ${list}`);
          return `Removed ${fmt(sel)}`;
        });

      case "duplicate":
        return this.stateChange(() => {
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
            this.markOf.push(this.markOf[q] ?? null);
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

/** Positions from a circuit's QUBIT_COORDS; qubits without go in a row below. None at all: undefined. */
function coordPositions(c: SteppedCircuit): Position[] | undefined {
  if (!c.coords.some(Boolean)) return undefined;
  const placed = c.coords.filter((p) => p !== null);
  const minX = Math.min(...placed.map((p) => p.x));
  const maxY = Math.max(...placed.map((p) => p.y));
  let spare = 0;
  return c.coords.map((p) => (p ? { x: p.x * SPACING, y: p.y * SPACING } : { x: (minX + spare++) * SPACING, y: (maxY + 1.5) * SPACING }));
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

/** Positions, styles, labels, marks and groups stored in our JSON export, if present. */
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
  const markOf = data.nodes.map((nd: any) => (QUBIT_MARKS.includes(nd?.data?.mark) ? nd.data.mark : null));
  return { positions, styles, styleOf, labelOf, markOf, groups, groupOf };
}
