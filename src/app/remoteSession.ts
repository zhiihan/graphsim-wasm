// The page's side of the editing session. The simulator runs in a Web Worker
// (session.worker.ts), so a long operation on a large graph leaves the page
// responsive. This class keeps a copy of what the worker last sent, so the
// page reads the state, positions, styles and log synchronously as it did
// from Session; operations are sent to the worker and return a Promise.
// One state-changing operation runs at a time: another started meanwhile is
// refused with a message, so it can't act on a selection that is out of date.

import type { StabilizerGraph } from "../core/stabilizerGraph";
import type { ShotNoise, SteppedCircuit } from "../core/stimCircuit";
import type { CodeInfo, LcComparison } from "../core/graphCode";
import type { LossAnalysis, LossBasis, LossDecoding } from "../core/lossDecoding";
import type { SplitDecomposition } from "../core/splitDecomposition";
import type { LossRunView } from "./session";
import type { StateFormat } from "./stateTable";
import type { QubitGroup } from "./qubitGroups";
import type { QubitStyle } from "./qubitStyles";
import { edgesOf, pythonScript, sessionJSON, type Operation, type Position, type QubitMark, type Result } from "./sessionData";
import type { MetaMethod, MetaView, Request, Response, StateMethod, StateView } from "./sessionHost";

/** How the page talks to the worker. `terminate` stops it mid-operation. */
export interface Transport {
  post(req: Request): void;
  onmessage: (res: Response) => void;
  terminate(): void;
}

/** A transport to a real Web Worker. */
export function workerTransport(): Transport {
  const worker = new Worker(new URL("./session.worker.ts", import.meta.url), { type: "module", name: "graphsim" });
  const t: Transport = {
    post: (req) => worker.postMessage(req),
    onmessage: () => {},
    terminate: () => worker.terminate(),
  };
  worker.onmessage = (e: MessageEvent<Response>) => t.onmessage(e.data);
  worker.onerror = (e) => t.onmessage({ id: -1, error: e.message || "the simulator stopped" });
  return t;
}

/** The quantum state as last sent by the worker, read like ClusterState. */
export class StateMirror {
  private cachedEdges: [number, number][] | null = null;
  constructor(private view: StateView) {}
  get numNodes(): number {
    return this.view.vops.length;
  }
  get vertexOperators(): string[] {
    return this.view.vops;
  }
  get adjacencyList(): number[][] {
    return this.view.adjacency;
  }
  /** Stabilizer generators, or null for a state too large for the State tab. */
  get stabilizers(): string[] | null {
    return this.view.stabilizers;
  }
  edges(): [number, number][] {
    return (this.cachedEdges ??= edgesOf(this.view.adjacency));
  }
}

const EMPTY_META: MetaView = {
  positions: [],
  styles: [],
  styleOf: [],
  labelOf: [],
  markOf: [],
  groups: [],
  groupOf: [],
  log: [],
  canUndo: false,
  canRedo: false,
  stepping: false,
  codeInput: null,
  codeGroup: null,
  codeQubits: null,
  lcGroups: null,
  lossRun: null,
};

interface Pending {
  resolve: (r: Response) => void;
  /** Counts toward `busy`. */
  blocking: boolean;
}

export class RemoteSession {
  state = new StateMirror({ vops: [], adjacency: [], stabilizers: [] });
  /**
   * The stabilizer graph of the state, when drawn is on: null if it could not
   * be drawn. undefined while drawn is off.
   */
  drawing: StabilizerGraph | null | undefined;
  /** Why `drawing` is null. */
  drawingError: string | undefined;
  /** `drawing` is null because the stabilizer graph has too many edges to draw. */
  drawingTooLarge = false;
  /**
   * The split decomposition of the graph as drawn, when it is shown: null for
   * a graph too large for it. undefined while it isn't shown.
   */
  split: SplitDecomposition | null | undefined;
  private meta: MetaView = EMPTY_META;

  /** Called when an operation starts or finishes running in the worker. */
  onBusyChange: (busy: boolean) => void = () => {};

  private transport: Transport;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private moves = new Map<number, Position>();
  private flushQueued = false;
  private drawn = false;
  private splitShown = false;

  constructor(private connect: () => Transport = workerTransport) {
    this.transport = this.attach();
  }

  /** Start the worker and wait for the empty session. */
  static async start(connect: () => Transport = workerTransport): Promise<RemoteSession> {
    const s = new RemoteSession(connect);
    const r = await s.send("sync", [], false);
    if (r.error) throw new Error(r.error);
    return s;
  }

  // ------------------------------------------------------------ reads

  get positions(): Position[] {
    return this.meta.positions;
  }
  get styles(): QubitStyle[] {
    return this.meta.styles;
  }
  get styleOf(): (string | null)[] {
    return this.meta.styleOf;
  }
  get labelOf(): (string | null)[] {
    return this.meta.labelOf;
  }
  get markOf(): (QubitMark | null)[] {
    return this.meta.markOf;
  }
  get groups(): QubitGroup[] {
    return this.meta.groups;
  }
  get groupOf(): (string | null)[] {
    return this.meta.groupOf;
  }
  get log(): string[] {
    return this.meta.log;
  }
  get canUndo(): boolean {
    return this.meta.canUndo;
  }
  get canRedo(): boolean {
    return this.meta.canRedo;
  }
  /** The state is a step of a Stim circuit; editing the graph clears it. */
  get stepping(): boolean {
    return this.meta.stepping;
  }
  /** An operation is running in the worker. */
  get busy(): boolean {
    for (const p of this.pending.values()) if (p.blocking) return true;
    return false;
  }

  styleById(id: string | null | undefined): QubitStyle | undefined {
    return id == null ? undefined : this.styles.find((s) => s.id === id);
  }
  qubitsWithStyle(id: string): number[] {
    return this.styleOf.flatMap((s, i) => (s === id ? [i] : []));
  }
  groupById(id: string | null | undefined): QubitGroup | undefined {
    return id == null ? undefined : this.groups.find((g) => g.id === id);
  }
  qubitsInGroup(id: string): number[] {
    return this.groupOf.flatMap((g, i) => (g === id ? [i] : []));
  }

  /** Whether qubit q has a loop (phase ±π/2) in the stabilizer graph as drawn. */
  drawnPhaseQuarter(q: number): boolean {
    return this.drawing?.nodes[q]?.loop ?? false;
  }

  /** Whether a and b are joined in the stabilizer graph as drawn (`drawn`) or in GraphSim's graph. */
  adjacent(a: number, b: number, drawn: boolean): boolean {
    if (!drawn) return this.state.adjacencyList[a]?.includes(b) ?? false;
    return this.drawing?.edges.some(([u, v]) => (u === a && v === b) || (u === b && v === a)) ?? false;
  }

  toJSON() {
    return sessionJSON({ ...this.meta, vops: this.state.vertexOperators, edges: this.state.edges() });
  }

  toPython(): string {
    return pythonScript(this.state.vertexOperators, this.state.edges(), this.codeInput);
  }

  /** The input vertex of the Code tab's graph code, or null. */
  get codeInput(): number | null {
    return this.meta.codeInput;
  }
  /** The code group's qubits (sorted), or null when there is no code. */
  /** The group that is the code, or null. */
  get codeGroup(): string | null {
    return this.meta.codeGroup;
  }
  get codeQubits(): number[] | null {
    return this.meta.codeQubits;
  }
  /** The LC tab has a reference pinned. */
  /** The two groups the LC tab compares, or null (a pinned state, or nothing). */
  get lcGroups(): [string, string] | null {
    return this.meta.lcGroups;
  }
  /** The Loss tab's decoding in progress, or null. */
  get lossRun(): LossRunView | null {
    return this.meta.lossRun;
  }

  /** Monte Carlo loss analysis of the code (blocking, so it can be cancelled). */
  async lossAnalyze(basis: LossBasis, transmission: number[], shots: number, seed: number): Promise<LossAnalysis> {
    const r = await this.send("lossAnalyze", [basis, transmission, shots, seed], true);
    if (r.error) throw new Error(r.error);
    return r.value as LossAnalysis;
  }
  /** Decodings for decision-tree nodes, one per prefix of outcomes. */
  async lossTree(basis: LossBasis, transmission: number[] | null, prefixes: boolean[][]): Promise<LossDecoding[]> {
    const r = await this.send("lossTree", [basis, transmission, prefixes], false);
    if (r.error) throw new Error(r.error);
    return r.value as LossDecoding[];
  }

  /**
   * The graph code with input codeInput, computed in the worker. Blocking, so
   * a slow distance search can be cancelled like any long operation.
   */
  async codeInfo(): Promise<{ info: CodeInfo | null; error?: string; scope?: number[] | null; leaving?: number }> {
    const r = await this.send("codeInfo", [], true);
    if (r.error) return { info: null, error: r.error };
    return r.value as { info: CodeInfo | null; error?: string; scope?: number[] | null; leaving?: number };
  }
  /** The code's encoder circuit as Stim text. Throws without a valid code. */
  async encoderCircuit(): Promise<string> {
    const r = await this.send("encoderCircuit", [], false);
    if (r.error) throw new Error(r.error);
    return r.value as string;
  }
  /** The state against the pinned LC reference (null: none pinned). Blocking, like codeInfo. */
  async lcCompare(): Promise<(LcComparison & { error?: string }) | null> {
    const r = await this.send("lcCompare", [], true);
    if (r.error) throw new Error(r.error);
    return r.value as (LcComparison & { error?: string }) | null;
  }

  /** The State tab as CSV, in the given format. Stabilizers of a large state are computed in the worker. */
  async toCSV(format: StateFormat = "vop"): Promise<string> {
    const r = await this.send("toCSV", [format], false);
    if (r.error) throw new Error(r.error);
    return r.value as string;
  }

  /** A Stim circuit split into steps, parsed in the worker. Throws if it isn't valid. */
  async parseCircuit(text: string, noise: boolean): Promise<SteppedCircuit> {
    const r = await this.send("parseCircuit", [text, noise], false);
    if (r.error) throw new Error(r.error);
    return r.value as SteppedCircuit;
  }

  /** Show a step of a Stim circuit (see Session.circuitStep). */
  circuitStep(text: string, noise: boolean, count: number, seed: number, mode: "show" | "resume" | "import") {
    return this.change("circuitStep", text, noise, count, seed, mode) as Promise<Result & { measurements?: number[]; shot?: ShotNoise }>;
  }

  /** The stabilizer graph, drawn or not (for the ZX exports). Computed in the worker. */
  async stabilizerGraph(): Promise<StabilizerGraph> {
    if (this.drawing) return this.drawing;
    const r = await this.send("stabilizerGraph", [], false);
    if (r.error) throw new Error(r.error);
    return r.value as StabilizerGraph;
  }

  // ------------------------------------------------------------ writes

  /** Moving nodes is not an undo step. Sent to the worker in batches. */
  setPosition(qubit: number, pos: Position) {
    if (qubit < 0 || qubit >= this.positions.length) return;
    const p = { x: pos.x, y: pos.y };
    this.positions[qubit] = p;
    this.moves.set(qubit, p);
    if (!this.flushQueued) {
      this.flushQueued = true;
      queueMicrotask(() => this.flushMoves());
    }
  }

  /**
   * Whether the page draws the stabilizer graph. While on, `drawing` follows
   * the state; it is computed in the worker, as it can take a while.
   */
  async setDrawn(on: boolean): Promise<void> {
    this.drawn = on;
    if (!on) {
      this.drawing = this.drawingError = undefined;
      this.drawingTooLarge = false;
    }
    await this.send("setDrawn", [on], false);
  }

  /** Whether the page shows the split decomposition. While on, `split` follows the state. */
  async setSplitShown(on: boolean): Promise<void> {
    if (on === this.splitShown) return;
    this.splitShown = on;
    if (!on) this.split = undefined;
    await this.send("setSplitShown", [on], false);
  }

  apply(op: Operation, selected: number[], selectedEdges: [number, number][] = []) {
    return this.change("apply", op, selected, selectedEdges);
  }
  undo() {
    return this.change("undo");
  }
  redo() {
    return this.change("redo");
  }
  reset() {
    return this.change("reset");
  }
  loadText(text: string) {
    return this.change("loadText", text);
  }
  loadJSON(data: object, log: string[] = [], message = "Loaded JSON") {
    return this.change("loadJSON", data, log, message);
  }
  importJSON(text: string, name = "Imported") {
    return this.change("importJSON", text, name);
  }
  assignStyle(qubits: number[], id: string | null) {
    return this.change("assignStyle", qubits, id);
  }
  setLabel(qubits: number[], text: string | null) {
    return this.change("setLabel", qubits, text);
  }
  flipNoise(qubit: number) {
    return this.change("flipNoise", qubit);
  }
  clearMarks(qubits: number[]) {
    return this.change("clearMarks", qubits);
  }
  addStyle(fields: Partial<Omit<QubitStyle, "id">> = {}) {
    return this.change("addStyle", fields) as Promise<Result & { id?: string }>;
  }
  updateStyle(id: string, fields: Partial<Omit<QubitStyle, "id">>) {
    return this.change("updateStyle", id, fields);
  }
  deleteStyle(id: string) {
    return this.change("deleteStyle", id);
  }
  group(qubits: number[], name?: string) {
    return this.change("group", qubits, name) as Promise<Result & { id?: string }>;
  }
  addToGroup(qubits: number[], id: string) {
    return this.change("addToGroup", qubits, id);
  }
  ungroup(qubits: number[]) {
    return this.change("ungroup", qubits);
  }
  deleteGroup(id: string) {
    return this.change("deleteGroup", id);
  }
  updateGroup(id: string, fields: { name?: string; color?: string }) {
    return this.change("updateGroup", id, fields);
  }
  setCodeInput(qubit: number | null) {
    return this.change("setCodeInput", qubit);
  }
  setLcGroups(a: string, b: string) {
    return this.change("setLcGroups", a, b);
  }
  setCodeGroup(id: string, input?: number) {
    return this.change("setCodeGroup", id, input);
  }
  applyLcOperation(oneStep = false) {
    return this.change("applyLcOperation", oneStep);
  }
  lossStart(basis: LossBasis, transmission: number[] | null) {
    return this.change("lossStart", basis, transmission);
  }
  lossStop() {
    return this.change("lossStop");
  }
  lossStep(there: boolean) {
    return this.change("lossStep", there);
  }
  lossReplay(outcomes: boolean[]) {
    return this.change("lossReplay", outcomes);
  }

  /**
   * Stop the running operation: the worker is replaced by a new one holding
   * the state as last drawn. The undo history is lost with the old worker.
   */
  async cancel(): Promise<Result> {
    if (!this.busy) return { ok: false, message: "Nothing to cancel" };
    this.transport.terminate();
    const stopped = [...this.pending.values()];
    this.pending.clear();
    this.moves.clear();
    this.transport = this.attach();
    for (const p of stopped) p.resolve({ id: 0, value: { ok: false, message: "Cancelled" } });
    const data = { ...this.meta, vops: this.state.vertexOperators, edges: this.state.edges() };
    this.post("setDrawn", [this.drawn]);
    this.post("setSplitShown", [this.splitShown]);
    const r = await this.send("restore", [data, this.meta.log, this.meta.codeInput, this.meta.codeGroup], true);
    if (r.error) return { ok: false, message: `Error: ${r.error}` };
    return { ok: true, message: "Cancelled. The graph is as it was, but the undo history was cleared." };
  }

  // ------------------------------------------------------------ plumbing

  private attach(): Transport {
    const t = this.connect();
    t.onmessage = (res) => this.receive(res);
    return t;
  }

  private async change(method: StateMethod | MetaMethod, ...args: unknown[]): Promise<Result> {
    if (this.busy) return { ok: false, message: "Still working on the last change. Wait for it, or press Cancel." };
    const r = await this.send(method, args, true);
    if (r.error) return { ok: false, message: `Error: ${r.error}` };
    return r.value as Result;
  }

  private post(method: string, args: unknown[]) {
    this.transport.post({ id: 0, method, args });
  }

  private send(method: string, args: unknown[], blocking: boolean): Promise<Response> {
    this.flushMoves();
    const id = this.nextId++;
    const wasBusy = this.busy;
    const done = new Promise<Response>((resolve) => this.pending.set(id, { resolve, blocking }));
    this.transport.post({ id, method, args });
    if (blocking && !wasBusy) this.onBusyChange(true);
    return done;
  }

  private flushMoves() {
    this.flushQueued = false;
    if (!this.moves.size) return;
    this.post("setPositions", [[...this.moves]]);
    this.moves.clear();
  }

  private receive(res: Response) {
    if (res.id === -1) {
      // The worker itself failed: answer everything still waiting.
      const all = [...this.pending.values()];
      this.pending.clear();
      for (const p of all) p.resolve({ id: 0, error: res.error });
      this.onBusyChange(false);
      return;
    }
    const p = this.pending.get(res.id);
    if (!p) return;
    this.pending.delete(res.id);
    if (res.state) {
      this.state = new StateMirror(res.state);
      this.drawing = res.state.drawing;
      this.drawingError = res.state.drawingError;
      this.drawingTooLarge = !!res.state.drawingTooLarge;
      this.split = res.state.split;
    }
    if (res.meta) {
      this.meta = res.meta;
      // Moves made on the page while the worker was busy are newer than its positions.
      for (const [q, pos] of this.moves) if (q < this.meta.positions.length) this.meta.positions[q] = pos;
    }
    p.resolve(res);
    if (p.blocking && !this.busy) this.onBusyChange(false);
  }
}
