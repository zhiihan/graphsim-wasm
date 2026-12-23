// The worker side of the editing session: owns the Session (and with it the
// WebAssembly simulator) and answers requests from the page with plain data.
// It does not use Worker APIs itself, so tests can drive it directly; see
// session.worker.ts for the worker that wraps it, and remoteSession.ts for
// the page's side.

import { DrawingTooLargeError, stabilizerGraph, type StabilizerGraph } from "../core/stabilizerGraph";
import { SPLIT_LIMIT, splitDecomposition, type SplitDecomposition } from "../core/splitDecomposition";
import { Session, type LossRunView } from "./session";
import { sessionJSON, type Position, type QubitMark } from "./sessionData";
import type { StateFormat } from "./stateTable";
import type { QubitGroup } from "./qubitGroups";
import type { QubitStyle } from "./qubitStyles";

/** The State tab lists at most this many qubits, so stabilizers are only sent up to here. */
export const STATE_TABLE_LIMIT = 300;

/**
 * A stabilizer graph with more edges than this is not sent: drawing it would
 * stall or crash the page. Rewriting a dense-enough state can give one with
 * close to n²/2 edges, e.g. about 980,000 for 2,000 qubits.
 */
export const MAX_DRAWN_EDGES = 100_000;

/** The quantum state as the page draws it. Sent only when it may have changed. */
export interface StateView {
  vops: string[];
  adjacency: number[][];
  /** Stabilizer generators, only for states the State tab shows in full. */
  stabilizers: string[] | null;
  /**
   * The stabilizer graph, when the page draws it: null if it could not be
   * drawn, undefined when the page draws VOP colours instead.
   */
  drawing?: StabilizerGraph | null;
  /** Why `drawing` is null. */
  drawingError?: string;
  /** `drawing` is null because it has more edges than the limit. */
  drawingTooLarge?: boolean;
  /**
   * The split decomposition of the graph as drawn, when the page shows it:
   * null over SPLIT_LIMIT qubits, undefined when it isn't shown.
   */
  split?: SplitDecomposition | null;
}

/** Everything else the page reads: positions, styles, labels, groups, log, undo. */
export interface MetaView {
  positions: Position[];
  styles: QubitStyle[];
  styleOf: (string | null)[];
  labelOf: (string | null)[];
  /** Marks left by lost fusions (see QubitMark). */
  markOf: (QubitMark | null)[];
  groups: QubitGroup[];
  groupOf: (string | null)[];
  log: string[];
  canUndo: boolean;
  canRedo: boolean;
  /** The state is a step of a Stim circuit (see Session.circuitStep). */
  stepping: boolean;
  /** The input vertex of the Code tab's graph code, or null. */
  codeInput: number | null;
  /** The group that is the code, or null. */
  codeGroup: string | null;
  /** The code group's qubits (sorted), or null. */
  codeQubits: number[] | null;
  /** The two groups the LC tab compares, or null. */
  lcGroups: [string, string] | null;
  /** The Loss tab's decoding in progress, or null. */
  lossRun: LossRunView | null;
}

export interface Request {
  /** 0 for a message that needs no answer. */
  id: number;
  method: string;
  args: unknown[];
}

export interface Response {
  id: number;
  value?: unknown;
  /** Set when the method threw, which Session methods normally don't. */
  error?: string;
  state?: StateView;
  meta?: MetaView;
}

/** Methods that may change the quantum state, so the page needs a new StateView. */
const STATE_METHODS = ["apply", "undo", "redo", "loadText", "loadJSON", "importJSON", "reset", "circuitStep", "applyLcOperation", "flipNoise", "lossStep", "lossReplay"] as const;
/** Methods that change only the drawing's extras. */
const META_METHODS = [
  "assignStyle",
  "setLabel",
  "clearMarks",
  "addStyle",
  "updateStyle",
  "deleteStyle",
  "group",
  "addToGroup",
  "ungroup",
  "deleteGroup",
  "updateGroup",
  "setCodeInput",
  "setCodeGroup",
  "setLcGroups",
  "lossStart",
  "lossStop",
] as const;

export type StateMethod = (typeof STATE_METHODS)[number];
export type MetaMethod = (typeof META_METHODS)[number];

export class SessionHost {
  constructor(private maxDrawnEdges = MAX_DRAWN_EDGES) {}

  private session = new Session();
  /** Whether the page draws the stabilizer graph, so it needs `drawing`. */
  private drawn = false;
  /** Whether the page shows the split decomposition, so it needs `split`. */
  private splitShown = false;
  /** The last stabilizer graph sent, kept while the state is unchanged. */
  private drawing: StabilizerGraph | null | undefined;
  private drawingError: string | undefined;
  private drawingTooLarge = false;

  handle(req: Request): Response | null {
    const { id, method, args } = req;
    try {
      const out = this.dispatch(method, args);
      return id === 0 ? null : { id, ...out };
    } catch (e) {
      if (id === 0) return null;
      return { id, error: e instanceof Error ? e.message : String(e), state: this.stateView(true), meta: this.metaView() };
    }
  }

  private dispatch(method: string, args: unknown[]): Omit<Response, "id"> {
    const s = this.session as unknown as Record<string, (...a: unknown[]) => unknown>;
    if ((STATE_METHODS as readonly string[]).includes(method)) {
      const value = s[method](...args) as { ok?: boolean };
      // A failed operation leaves the state as it was.
      const changed = value?.ok !== false;
      return { value, state: changed ? this.stateView(true) : undefined, meta: this.metaView() };
    }
    if ((META_METHODS as readonly string[]).includes(method)) {
      return { value: s[method](...args), meta: this.metaView() };
    }
    switch (method) {
      case "sync":
        return { state: this.stateView(true), meta: this.metaView() };
      case "setPositions": {
        for (const [q, p] of args[0] as [number, Position][]) this.session.setPosition(q, p);
        return {};
      }
      case "setDrawn": {
        const on = !!args[0];
        if (on === this.drawn) return {};
        this.drawn = on;
        return { state: this.stateView(false) };
      }
      case "setSplitShown": {
        const on = !!args[0];
        if (on === this.splitShown) return {};
        this.splitShown = on;
        return { state: this.stateView(false) };
      }
      case "stabilizerGraph":
        return { value: this.drawing ?? stabilizerGraph(this.session.state) };
      case "parseCircuit":
        return { value: this.session.parseCircuit(args[0] as string, args[1] as boolean) };
      case "toCSV": {
        const format = args[0] as StateFormat;
        const drawing = format === "vop" ? null : (this.drawing ?? stabilizerGraph(this.session.state));
        return { value: this.session.toCSV(format, drawing) };
      }
      case "codeInfo":
        return { value: this.session.codeInfo() };
      case "encoderCircuit":
        return { value: this.session.encoderCircuit() };
      case "lcCompare":
        return { value: this.session.lcCompare() };
      case "lossAnalyze": {
        const [basis, transmission, shots, seed] = args as Parameters<Session["lossAnalyze"]>;
        return { value: this.session.lossAnalyze(basis, transmission, shots, seed) };
      }
      case "lossTree": {
        const [basis, transmission, prefixes] = args as Parameters<Session["lossTree"]>;
        return { value: this.session.lossTree(basis, transmission, prefixes) };
      }
      case "restore": {
        // A fresh session holding a copy of the page's drawing, with no undo
        // history (after the previous worker was stopped mid-operation).
        const [data, log, codeInput, codeGroup] = args as [Parameters<typeof sessionJSON>[0], string[], number | null | undefined, string | null | undefined];
        this.session = new Session();
        const value = this.session.loadJSON(sessionJSON(data), log, "Restored");
        if (codeGroup) this.session.setCodeGroup(codeGroup, codeInput ?? undefined);
        this.session.clearHistory();
        return { value, state: this.stateView(true), meta: this.metaView() };
      }
    }
    throw new Error(`Unknown session method ${method}`);
  }

  /** `changed`: the state may differ from the last view, so recompute the drawing. */
  private stateView(changed: boolean): StateView {
    const st = this.session.state;
    if (changed) this.drawing = undefined;
    if (this.drawn && this.drawing === undefined) {
      this.drawingError = undefined;
      this.drawingTooLarge = false;
      try {
        this.drawing = stabilizerGraph(st, this.maxDrawnEdges);
        const m = this.drawing.edges.length;
        if (m > this.maxDrawnEdges) {
          this.drawing = null;
          this.drawingTooLarge = true;
          this.drawingError = `the stabilizer graph has ${m.toLocaleString("en-US")} edges, too many to draw`;
        }
      } catch (e) {
        this.drawing = null;
        this.drawingTooLarge = e instanceof DrawingTooLargeError;
        this.drawingError =
          e instanceof DrawingTooLargeError
            ? `the stabilizer graph has over ${this.maxDrawnEdges.toLocaleString("en-US")} edges, too many to draw`
            : "could not draw the stabilizer graph";
      }
    }
    return {
      vops: st.vertexOperators,
      adjacency: st.adjacencyList,
      stabilizers: st.numNodes <= STATE_TABLE_LIMIT ? st.stabilizers : null,
      drawing: this.drawn ? this.drawing : undefined,
      drawingError: this.drawn ? this.drawingError : undefined,
      drawingTooLarge: this.drawn && this.drawingTooLarge,
      split: this.splitShown ? this.split() : undefined,
    };
  }

  /** Of the graph the page draws, which local complementations may have changed. */
  private split(): SplitDecomposition | null {
    const st = this.session.state;
    if (st.numNodes > SPLIT_LIMIT) return null;
    return splitDecomposition(st.numNodes, (this.drawn && this.drawing?.edges) || st.edges());
  }

  private metaView(): MetaView {
    const s = this.session;
    return {
      positions: s.positions,
      styles: s.styles,
      styleOf: s.styleOf,
      labelOf: s.labelOf,
      markOf: s.markOf,
      groups: s.groups,
      groupOf: s.groupOf,
      log: s.log,
      canUndo: s.canUndo,
      canRedo: s.canRedo,
      stepping: s.stepping,
      codeInput: s.codeInput,
      codeGroup: s.codeGroup,
      codeQubits: s.codeQubits,
      lcGroups: s.lcGroups,
      lossRun: s.lossRun,
    };
  }
}
