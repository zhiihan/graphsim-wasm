// Loss-tolerant measurement of a graph code's logical qubit, with GraphSim's
// LossDecoder (method "register": each decoding is polynomial). After Bell,
// Pettersson and Paesani, PRX Quantum 4, 020328 (2023).
//
// A decoder asks for one single-qubit measurement at a time and is told
// whether the qubit was there or lost; decode(outcomes) replays a decoding
// from those answers. Everything here returns plain data for the page.

import { graphsim, type GraphCode, type LossDecoder } from "./graphsim";
import type { ClusterState } from "./clusterState";

export type LossBasis = "X" | "Y" | "Z" | "arbitrary";
export const LOSS_BASES: LossBasis[] = ["X", "Y", "Z", "arbitrary"];

export interface LossAttempt {
  qubit: number;
  /** "X", "Y" or "Z", or "arbitrary" for the target of an arbitrary-basis measurement. */
  basis: string;
}

export interface LossStrategy {
  target: number;
  /** [qubit, Pauli] for each qubit measured. */
  pattern: [number, string][];
  checks: [string, string];
}

/** Where a decoding has got to (LossDecoder.decode). */
export interface LossDecoding {
  finished: boolean;
  /** null until finished. */
  success: boolean | null;
  next: LossAttempt | null;
  /** The attempts that succeeded, in order. */
  measured: LossAttempt[];
  /** The qubits found lost, in order. */
  lost: number[];
  /** Pauli bases, on success: the logical operator read out, over the code qubits. */
  logical_operator: string | null;
  /** Arbitrary basis, on success: the strategy completed. */
  strategy: LossStrategy | null;
}

/**
 * A decoder for the code of `state` with input `input`, kept with its code
 * (both live in WebAssembly memory: free them with dispose()).
 */
export class Decoder {
  readonly qubits: number[];
  private constructor(
    private code: GraphCode,
    private dec: LossDecoder,
    readonly basis: LossBasis,
    /** One transmission per code qubit (in the order of `qubits`), or null for the paper's policy. */
    readonly transmission: number[] | null,
    /** Labels in `state` to report qubits by (a code made of chosen qubits), or null. */
    private map: number[] | null,
  ) {
    this.qubits = (code.qubits() as number[]).map((q) => this.label(q));
  }

  private label(q: number): number {
    return this.map ? this.map[q] : q;
  }

  /**
   * `map[q]`, when given, is the label to report qubit q of `state` by (for a
   * code read off a renumbered part of a bigger graph).
   */
  static create(state: ClusterState, input: number, basis: LossBasis, transmission: number[] | null = null, map: number[] | null = null): Decoder {
    if (!LOSS_BASES.includes(basis)) throw new Error(`Unknown basis ${basis}`);
    const code = state.newCode([input]);
    try {
      if (transmission && transmission.length !== code.n()) throw new Error("transmission needs one value per code qubit");
      const gs = graphsim();
      const dec = transmission ? new gs.LossDecoder(code, basis, 0, transmission) : new gs.LossDecoder(code, basis);
      return new Decoder(code, dec, basis, transmission, map);
    } catch (e) {
      code.delete();
      throw e;
    }
  }

  get n(): number {
    return this.qubits.length;
  }

  get policy(): string {
    return this.dec.policy();
  }

  decode(outcomes: boolean[]): LossDecoding {
    const d = this.dec.decode(outcomes) as LossDecoding;
    if (!this.map) return d;
    const at = (a: LossAttempt): LossAttempt => ({ ...a, qubit: this.label(a.qubit) });
    return {
      ...d,
      next: d.next && at(d.next),
      measured: d.measured.map(at),
      lost: d.lost.map((q) => this.label(q)),
      strategy: d.strategy && { ...d.strategy, target: this.label(d.strategy.target), pattern: d.strategy.pattern.map(([q, p]) => [this.label(q), p] as [number, string]) },
    };
  }

  /** Pauli bases, after success: the logical value as a bit (0 for +1). */
  logicalOutcome(outcomes: boolean[], results: number[]): number {
    return this.dec.logical_outcome(outcomes, results);
  }

  /** `shots` Monte Carlo decodings at the given transmission: how many succeeded. */
  successes(transmission: number | number[], shots: number, seed: number): number {
    const ok = this.dec.sample_shots(transmission, shots, seed) as Uint8Array;
    let k = 0;
    for (const b of ok) k += b;
    return k;
  }

  /** The fewest losses that can make this decoder fail, or null if none up to `maxLosses`. */
  lossDistance(maxLosses?: number): number | null {
    return (maxLosses === undefined ? this.dec.loss_distance() : this.dec.loss_distance(maxLosses)) as number | null;
  }

  dispose(): void {
    this.dec.delete();
    this.code.delete();
  }
}

/** One point of the success curve: `successes` of `shots` decodings at transmission `eta`. */
export interface CurvePoint {
  eta: number;
  successes: number;
  shots: number;
}

export interface LossAnalysis {
  basis: LossBasis;
  n: number;
  policy: string;
  /** Uniform transmission 0.05, 0.10, ..., 1. */
  curve: CurvePoint[];
  /** At the transmission set in the tab (per-qubit overrides included). */
  here: CurvePoint;
  /** The estimated break-even transmission (where the curve crosses P = eta), or null. */
  breakEven: number | null;
  lossDistance: number | null;
  /** loss_distance was searched up to this many losses. */
  lossDistanceLimit: number;
}

/** Loss distance search: about n^t decodings for t losses, so stop where that passes this. */
export const LOSS_DISTANCE_BUDGET = 2e5;

export function lossDistanceLimit(n: number, budget = LOSS_DISTANCE_BUDGET): number {
  let t = 1;
  while (t < n && Math.pow(n, t + 1) <= budget) t++;
  return t;
}

/**
 * Where a curve of success against transmission crosses the diagonal P = eta,
 * by linear interpolation between points (the lowest eta above which the
 * code beats a bare qubit), or null if it never does.
 */
export function breakEven(curve: { eta: number; rate: number }[]): number | null {
  const pts = [...curve].sort((a, b) => a.eta - b.eta);
  for (let i = pts.length - 1; i > 0; i--) {
    const a = pts[i - 1];
    const b = pts[i];
    const da = a.rate - a.eta;
    const db = b.rate - b.eta;
    if (db > 0 && da <= 0) return a.eta + ((b.eta - a.eta) * -da) / (db - da);
  }
  return null;
}

/** The analysis of the Loss tab: a Monte Carlo curve, the estimate at `transmission`, and the loss distance. */
export function analyze(state: ClusterState, input: number, basis: LossBasis, transmission: number[], shots: number, seed: number): LossAnalysis {
  const uniform = Decoder.create(state, input, basis);
  let ranked: Decoder | null = null;
  try {
    const curve: CurvePoint[] = [];
    for (let i = 1; i <= 20; i++) {
      const eta = i / 20;
      curve.push({ eta, successes: uniform.successes(eta, shots, seed + i), shots });
    }
    const allSame = transmission.every((t) => t === transmission[0]);
    ranked = allSame ? null : Decoder.create(state, input, basis, transmission);
    const hereShots = shots * 4;
    const here = { eta: transmission.reduce((a, b) => a + b, 0) / Math.max(1, transmission.length), successes: (ranked ?? uniform).successes(allSame ? transmission[0] ?? 1 : transmission, hereShots, seed), shots: hereShots };
    const limit = lossDistanceLimit(uniform.n);
    return {
      basis,
      n: uniform.n,
      policy: (ranked ?? uniform).policy,
      curve,
      here,
      breakEven: breakEven(curve.map((p) => ({ eta: p.eta, rate: p.successes / p.shots }))),
      lossDistance: uniform.lossDistance(limit),
      lossDistanceLimit: limit,
    };
  } finally {
    uniform.dispose();
    ranked?.dispose();
  }
}

/** A node of the decision tree: the decoding after `outcomes`. */
export interface TreeNode {
  outcomes: boolean[];
  decoding: LossDecoding;
}
