// What a noise channel does to each qubit it acts on, read off its Stim
// instruction: the probability of an X, Y or Z error, of a loss
// (HERALDED_ERASE), and of a flipped measurement result. Two-qubit channels
// are given as the marginal on each qubit. Plain data, no WebAssembly.

export interface QubitNoise {
  X: number;
  Y: number;
  Z: number;
  /** Lost (GraphSim's reading of HERALDED_ERASE). */
  loss: number;
  /** The measurement result is flipped (M(p), MX(p), ...). */
  flip: number;
  /** The error is heralded (HERALDED_PAULI_CHANNEL_1), so a decoder knows when it happened. */
  heralded?: boolean;
  /** ELSE_CORRELATED_ERROR: the probability only applies if no earlier error of the chain fired. */
  conditional?: boolean;
}

export const NOISE_KINDS = ["X", "Y", "Z", "loss", "flip"] as const;
export type NoiseKind = (typeof NOISE_KINDS)[number];

const none = (): QubitNoise => ({ X: 0, Y: 0, Z: 0, loss: 0, flip: 0 });

/** The order of PAULI_CHANNEL_2's 15 arguments: IX, IY, IZ, XI, XX, ..., ZZ. */
const PAIRS = ["IX", "IY", "IZ", "XI", "XX", "XY", "XZ", "YI", "YX", "YY", "YZ", "ZI", "ZX", "ZY", "ZZ"];

const MEASURE = new Set(["M", "MX", "MY", "MR", "MRX", "MRY", "MXX", "MYY", "MZZ", "MPP"]);

/**
 * The effect of one step's instruction on each of `qubits` (the step's
 * qubits, in order), or null when it has no noise. `targets` are the step's
 * Stim targets, needed for E / ELSE_CORRELATED_ERROR ("X1", "Y2").
 */
export function stepNoise(name: string, args: number[], targets: string[], qubits: number[]): QubitNoise[] | null {
  const p = args[0] ?? 0;
  const each = (f: (q: number, i: number) => QubitNoise) => qubits.map(f);
  switch (name) {
    case "X_ERROR":
    case "Y_ERROR":
    case "Z_ERROR": {
      const k = name[0] as "X" | "Y" | "Z";
      return each(() => ({ ...none(), [k]: p }));
    }
    case "DEPOLARIZE1":
      return each(() => ({ ...none(), X: p / 3, Y: p / 3, Z: p / 3 }));
    case "PAULI_CHANNEL_1":
      return each(() => ({ ...none(), X: args[0] ?? 0, Y: args[1] ?? 0, Z: args[2] ?? 0 }));
    case "DEPOLARIZE2":
      // 15 two-qubit Paulis, each p/15: on each qubit, X, Y and Z come up 4 times each.
      return each(() => ({ ...none(), X: (4 * p) / 15, Y: (4 * p) / 15, Z: (4 * p) / 15 }));
    case "PAULI_CHANNEL_2":
      return each((_, i) => {
        const out = none();
        PAIRS.forEach((pair, k) => {
          const letter = pair[i] as "I" | "X" | "Y" | "Z";
          if (letter !== "I") out[letter] += args[k] ?? 0;
        });
        return out;
      });
    case "E":
    case "ELSE_CORRELATED_ERROR": {
      const conditional = name !== "E";
      return targets.map((t) => {
        const letter = t.replace("!", "")[0]?.toUpperCase() as "X" | "Y" | "Z";
        const out = none();
        if (letter === "X" || letter === "Y" || letter === "Z") out[letter] = p;
        return conditional ? { ...out, conditional } : out;
      });
    }
    case "HERALDED_ERASE":
      return each(() => ({ ...none(), loss: p }));
    case "HERALDED_PAULI_CHANNEL_1":
      // Arguments: no error (heralded), X, Y, Z.
      return each(() => ({ ...none(), X: args[1] ?? 0, Y: args[2] ?? 0, Z: args[3] ?? 0, heralded: true }));
  }
  if (MEASURE.has(name) && p > 0) return each(() => ({ ...none(), flip: p }));
  return null;
}

/** Total probability that a channel does anything to the qubit. */
export function total(n: QubitNoise): number {
  return n.X + n.Y + n.Z + n.loss + n.flip;
}

/**
 * Per qubit, the expected number of each kind of error over a whole circuit
 * (the sum of each step's probabilities: the first-order error budget).
 */
export function noiseBudget(numQubits: number, steps: { qubits: number[]; noise?: QubitNoise[] | null }[]): QubitNoise[] {
  const out = Array.from({ length: numQubits }, none);
  for (const s of steps) {
    s.noise?.forEach((n, i) => {
      const q = s.qubits[i];
      if (q === undefined || q >= numQubits) return;
      for (const k of NOISE_KINDS) out[q][k] += n[k];
    });
  }
  return out;
}

/** A probability as a short percentage: "1%", "0.1%", "0.033%". */
export function percent(p: number): string {
  if (p === 0) return "0";
  const v = p * 100;
  return `${v >= 10 ? v.toFixed(0) : v >= 1 ? +v.toFixed(1) : +v.toPrecision(2)}%`;
}

/**
 * The expected number of each kind of error in one shot, to first order.
 * A flipped result counts once per measurement, also for a measurement of
 * several qubits (MXX, MPP), where `noiseBudget` charges it to each qubit.
 */
export function expectedPerShot(steps: { noise?: QubitNoise[] | null }[]): Record<NoiseKind, number> {
  const out = { X: 0, Y: 0, Z: 0, loss: 0, flip: 0 };
  for (const s of steps) {
    if (!s.noise?.length) continue;
    for (const n of s.noise) for (const k of ["X", "Y", "Z", "loss"] as const) out[k] += n[k];
    out.flip += Math.max(...s.noise.map((n) => n.flip));
  }
  return out;
}
