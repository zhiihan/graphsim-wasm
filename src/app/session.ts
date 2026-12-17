// Editing session for the 2D app: the quantum state, node positions, the move
// log, and undo/redo. No DOM code here, so it can be unit tested.

import {
  ClusterState,
  type Basis,
  type Force,
  type FusionForce,
  type FusionMode,
  type FusionType,
} from "../core/clusterState";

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
  log: string[];
}

const MAX_HISTORY = 100;
const OFFSET = 50;

const SINGLE_NAMES = { LC: "local complementation", LCR: "LC rewrite" } as Record<string, string>;

export class Session {
  state: ClusterState;
  /** positions[i] is where qubit i is drawn. */
  positions: Position[];
  log: string[];
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];

  constructor(state = new ClusterState(), positions?: Position[], log: string[] = []) {
    this.state = state;
    this.positions = positions ?? defaultPositions(state.numNodes);
    this.log = log;
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  private snapshot(): Snapshot {
    return { state: this.state.copy(), positions: this.positions.map((p) => ({ ...p })), log: [...this.log] };
  }

  private restore(s: Snapshot) {
    this.state.dispose();
    this.state = s.state;
    this.positions = s.positions;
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

  /** Moving nodes is not an undo step (matches dragging in the Python app). */
  setPosition(qubit: number, pos: Position) {
    if (qubit >= 0 && qubit < this.positions.length) this.positions[qubit] = { x: pos.x, y: pos.y };
  }

  /** Replace everything with a new state (undoable). */
  load(state: ClusterState, positions?: Position[], log?: string[], message = "Loaded graph"): Result {
    return this.transaction(() => {
      this.state.dispose();
      this.state = state;
      this.positions = positions ?? defaultPositions(state.numNodes);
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
        return this.load(state, positionsFromJSON(data, state.numNodes), [], "Loaded JSON");
      }
      const { state, log } = ClusterState.fromStringWithLog(trimmed);
      return this.load(state, undefined, log.split("\n"), "Loaded script");
    } catch (e) {
      return { ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  reset(): Result {
    return this.load(new ClusterState(), [], [], "Reset");
  }

  /** Node-link JSON (readable by the Python app) with positions added to each node. */
  toJSON() {
    const json = this.state.toJSON();
    json.nodes.forEach((n, i) => {
      (n.data as Record<string, unknown>).position = this.positions[i];
    });
    return json;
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
          this.log.push(`ADD_NODE ${idx}`);
          for (const q of sel) this.log.push(`ADD_EDGE ${idx} ${q}`);
          return sel.length ? `Added node ${idx} connected to ${fmt(sel)}` : `Added node ${idx}`;
        });

      case "removeNodes":
        return this.transaction(() => {
          s.removeNode(sel);
          const drop = new Set(sel);
          this.positions = this.positions.filter((_, i) => !drop.has(i));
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
