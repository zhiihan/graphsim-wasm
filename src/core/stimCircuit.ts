// Stim circuits, run gate by gate with graphsim.Circuit.
//
// GraphSim's Circuit (a strict subset of Stim's circuit language) parses and
// validates the text, and prints it back in canonical form. That canonical
// text is split here into steps: one gate on one qubit or one pair, one Pauli
// product of MPP, one noise channel on one qubit, and so on. REPEAT blocks are
// unrolled. Annotations (TICK, DETECTOR, QUBIT_COORDS, ...) are kept in the
// text but are not steps of their own, since they don't change the state.
//
// The state after step k is the final register of one shot of the circuit cut
// after step k. Every cut uses the same seed, and GraphSim draws random
// numbers in program order, so the cuts all follow the same shot: a
// measurement keeps its outcome as you step past it.

import { stepNoise } from "./noiseChannels";
import { graphsim } from "./graphsim";
import { ClusterState, MAX_QUBITS } from "./clusterState";
import type { CircuitOptions, CircuitStep, ShotNoise, SteppedCircuit, StepNoise } from "./stimData";

export { STIM_EXAMPLES, layerEnds, type CircuitOptions, type CircuitStep, type ShotNoise, type SteppedCircuit, type StepNoise } from "./stimData";

/** Most steps a circuit may unroll to, so a large REPEAT can't freeze the tab. */
export const MAX_STEPS = 20000;

/** Instructions that act on pairs of targets. */
const PAIR_GATES = new Set(["CX", "CY", "CZ", "SWAP", "MXX", "MYY", "MZZ", "DEPOLARIZE2", "PAULI_CHANNEL_2"]);
/** Instructions that don't change the state. */
const ANNOTATIONS = new Set(["TICK", "DETECTOR", "OBSERVABLE_INCLUDE", "QUBIT_COORDS", "SHIFT_COORDS", "MPAD"]);
/** Noise channels. Their arguments are probabilities. */
const NOISE = new Set([
  "X_ERROR",
  "Y_ERROR",
  "Z_ERROR",
  "DEPOLARIZE1",
  "DEPOLARIZE2",
  "PAULI_CHANNEL_1",
  "PAULI_CHANNEL_2",
  "E",
  "ELSE_CORRELATED_ERROR",
  "HERALDED_ERASE",
  "HERALDED_PAULI_CHANNEL_1",
]);
/** Noise that writes to the measurement record, so it can't just be dropped. */
const HERALDED = new Set(["HERALDED_ERASE", "HERALDED_PAULI_CHANNEL_1"]);
/** Instructions whose arguments are a measurement flip probability. */
const MEASUREMENTS = new Set(["M", "MX", "MY", "MR", "MRX", "MRY", "MXX", "MYY", "MZZ", "MPP"]);


const LINE = /^([A-Za-z_][A-Za-z0-9_]*)(\[[^\]]*\])?(?:\(([^)]*)\))?\s*(.*)$/;

interface Parsed {
  name: string;
  tag: string;
  args: number[];
  targets: string[];
}

function parseLine(line: string): Parsed {
  const m = LINE.exec(line.trim());
  if (!m) throw new Error(`Could not read the line "${line}"`);
  const args = m[3] ? m[3].split(",").map((a) => Number(a.trim())) : [];
  return { name: m[1].toUpperCase(), tag: m[2] ?? "", args, targets: m[4].split(/\s+/).filter(Boolean) };
}

function format(p: Parsed, targets: string[], args = p.args): string {
  const head = p.name + p.tag + (args.length ? `(${args.join(", ")})` : "");
  return targets.length ? `${head} ${targets.join(" ")}` : head;
}

/** Qubit index of a target such as "5", "!5", "X5", "!Y2"; null for rec[-1] and "*". */
function qubitOf(target: string): number | null {
  const m = /^!?[XYZ]?(\d+)$/i.exec(target);
  return m ? Number(m[1]) : null;
}

/** Split a list of targets into products joined by "*" (for MPP and friends). */
function products(targets: string[]): string[][] {
  const out: string[][] = [];
  for (const t of targets) {
    for (const [i, piece] of t.split("*").entries()) {
      if (i === 0) out.push([piece]);
      else out[out.length - 1].push(piece);
    }
  }
  return out.filter((p) => p.every(Boolean));
}

/** Flatten canonical text into lines, unrolling REPEAT blocks. */
function unroll(text: string): string[] {
  const lines = text.split("\n");
  let pos = 0;
  let total = 0;
  const block = (): string[] => {
    const out: string[] = [];
    while (pos < lines.length) {
      const line = lines[pos++].trim();
      if (!line) continue;
      if (line === "}") return out;
      const rep = /^REPEAT(?:\[[^\]]*\])?\s+(\d+)\s*\{$/.exec(line);
      if (rep) {
        const body = block();
        const count = Number(rep[1]);
        if (body.length * count + total > MAX_STEPS * 4) throw new Error(`The circuit unrolls to more than ${MAX_STEPS} steps`);
        for (let i = 0; i < count; i++) out.push(...body);
        total += body.length * count;
      } else {
        out.push(line);
        total++;
      }
    }
    return out;
  };
  return block();
}

/**
 * Parse Stim circuit text with graphsim.Circuit and split it into steps.
 * Throws an Error with GraphSim's message if the circuit is not valid.
 */
export function stepCircuit(text: string, options: CircuitOptions = {}): SteppedCircuit {
  const keepNoise = options.noise ?? true;
  const c = new (graphsim().Circuit)(text);
  let canonical: string;
  let numQubits: number;
  let numMeasurements: number;
  try {
    canonical = c.str();
    numQubits = c.num_qubits();
    numMeasurements = c.num_measurements();
  } finally {
    c.delete();
  }
  if (numQubits > MAX_QUBITS) throw new Error(`At most ${MAX_QUBITS} qubits are supported`);

  const steps: CircuitStep[] = [];
  const before: string[] = [];
  const coords: SteppedCircuit["coords"] = Array(numQubits).fill(null);
  const shift = [0, 0];
  let pending: string[] = [];
  let tick = 0;
  let hasNoise = false;

  let current: Parsed | null = null;
  let currentArgs: number[] = [];
  const push = (text: string, qubits: number[], measurements: number, targets: string[] = []) => {
    if (steps.length >= MAX_STEPS) throw new Error(`The circuit has more than ${MAX_STEPS} steps`);
    before.push(pending.join("\n"));
    pending = [];
    const noise = current ? stepNoise(current.name, currentArgs, targets, qubits) : null;
    steps.push(noise ? { text, tick, qubits, measurements, noise } : { text, tick, qubits, measurements });
  };

  for (const line of unroll(canonical)) {
    const p = parseLine(line);
    if (ANNOTATIONS.has(p.name)) {
      pending.push(line);
      if (p.name === "TICK") tick++;
      if (p.name === "SHIFT_COORDS") p.args.slice(0, 2).forEach((a, i) => (shift[i] += a));
      if (p.name === "QUBIT_COORDS") {
        for (const t of p.targets) {
          const q = qubitOf(t);
          if (q !== null && q < numQubits) coords[q] = { x: (p.args[0] ?? 0) + shift[0], y: (p.args[1] ?? 0) + shift[1] };
        }
      }
      continue;
    }
    const noise = NOISE.has(p.name);
    hasNoise ||= noise || (MEASUREMENTS.has(p.name) && p.args.some((a) => a !== 0));
    let args = p.args;
    if (!keepNoise && noise) {
      // Heralded channels still record a (zero) herald, so detectors keep pointing at the right results.
      if (HERALDED.has(p.name)) pending.push(format(p, p.targets, args.map(() => 0)));
      continue;
    }
    if (!keepNoise && MEASUREMENTS.has(p.name)) args = [];

    const measures = MEASUREMENTS.has(p.name) || HERALDED.has(p.name);
    current = p;
    currentArgs = args;
    if (p.name === "MPP") {
      for (const prod of products(p.targets)) push(format(p, [prod.join("*")], args), prod.map(qubitOf).filter((q) => q !== null), 1, prod);
    } else if (p.name === "E" || p.name === "ELSE_CORRELATED_ERROR") {
      // A correlated error is one event on all its targets.
      push(format(p, p.targets, args), p.targets.map(qubitOf).filter((q) => q !== null), 0, p.targets);
    } else if (PAIR_GATES.has(p.name)) {
      for (let i = 0; i + 1 < p.targets.length; i += 2) {
        const pair = p.targets.slice(i, i + 2);
        push(format(p, pair, args), pair.map(qubitOf).filter((q) => q !== null), measures ? 1 : 0, pair);
      }
    } else if (p.targets.length === 0) {
      push(format(p, [], args), [], 0);
    } else {
      for (const t of p.targets) push(format(p, [t], args), [qubitOf(t)].filter((q) => q !== null), measures ? 1 : 0, [t]);
    }
  }
  before.push(pending.join("\n"));

  return { text: canonical, numQubits, numMeasurements, hasNoise, steps, before, ticks: tick, coords };
}

/** Stim text of the circuit cut after the first `count` steps. */
export function prefixText(circuit: SteppedCircuit, count: number): string {
  const parts: string[] = [];
  // Mention the last qubit, so every cut has all the circuit's qubits.
  if (circuit.numQubits > 0) parts.push(`I ${circuit.numQubits - 1}`);
  for (let i = 0; i < count; i++) {
    if (circuit.before[i]) parts.push(circuit.before[i]);
    parts.push(circuit.steps[i].text);
  }
  // At the end, keep the trailing annotations (detectors on the last measurements).
  if (count === circuit.steps.length && circuit.before[count]) parts.push(circuit.before[count]);
  return parts.join("\n");
}

export interface StepResult extends ShotNoise {
  state: ClusterState;
  /** Measurement results recorded so far, in order. */
  measurements: number[];
}

/** Instruction name of a step's text, e.g. "MPP" for "MPP(0.01) X0*X1". */
const stepGate = (text: string) => /^[A-Z_0-9]+/.exec(text)?.[0] ?? "";
const RESETS = new Set(["R", "RX", "RY", "MR", "MRX", "MRY"]);

interface NoiseEventJS {
  gate: string;
  qubits: number[];
  paulis: string;
  measurement: number | null;
}

/**
 * Place each noise event on its step. Events come in program order, and each
 * step fires at most one, so each event goes to the next step with the same
 * gate whose qubits include the event's.
 */
export function placeNoise(circuit: SteppedCircuit, count: number, events: NoiseEventJS[]): StepNoise[] {
  const out: StepNoise[] = [];
  let i = 0;
  for (const e of events) {
    while (i < count && !(stepGate(circuit.steps[i].text) === e.gate && e.qubits.every((q) => circuit.steps[i].qubits.includes(q)))) i++;
    if (i >= count) break;
    out.push({ step: i, gate: e.gate, qubits: [...e.qubits], paulis: e.paulis, measurement: e.measurement });
    i++;
  }
  return out;
}

/** Qubits lost after `count` steps: lost by a HERALDED_ERASE, not reset since. SWAP moves a lost photon. */
export function lostQubits(circuit: SteppedCircuit, count: number, noise: StepNoise[]): number[] {
  const lost = new Set<number>();
  const losses = new Map<number, number[]>();
  for (const n of noise) if (n.gate === "HERALDED_ERASE") losses.set(n.step, n.qubits);
  for (let i = 0; i < count; i++) {
    const step = circuit.steps[i];
    const gate = stepGate(step.text);
    for (const q of losses.get(i) ?? []) lost.add(q);
    if (RESETS.has(gate)) for (const q of step.qubits) lost.delete(q);
    if (gate === "SWAP" && step.qubits.length === 2) {
      const [a, b] = step.qubits;
      const la = lost.has(a), lb = lost.has(b);
      lost.delete(a);
      lost.delete(b);
      if (la) lost.add(b);
      if (lb) lost.add(a);
    }
  }
  return [...lost].sort((a, b) => a - b);
}

const bits = (xs: unknown) => Array.from(xs as ArrayLike<number>, Number);

/**
 * Run one shot of the circuit cut after `count` steps (0 = the start, every
 * qubit in |0>), and return the graph state it leaves and the shot's noise.
 */
export function runSteps(circuit: SteppedCircuit, count: number, seed: number): StepResult {
  count = Math.max(0, Math.min(circuit.steps.length, Math.floor(count)));
  const c = new (graphsim().Circuit)(prefixText(circuit, count));
  try {
    const shot = c.simulate_shot(seed);
    if (!shot) throw new Error("GraphSim did not return a shot");
    try {
      const reg = shot.register();
      if (!reg) throw new Error("GraphSim did not return a register");
      const noise = placeNoise(circuit, count, shot.errors as NoiseEventJS[]);
      return {
        state: ClusterState.fromRegister(reg),
        measurements: bits(shot.measurements),
        erased: bits(shot.erased),
        flipped: bits(shot.flipped),
        frame: String(shot.frame),
        lost: lostQubits(circuit, count, noise),
        noise,
      };
    } finally {
      shot.delete();
    }
  } finally {
    c.delete();
  }
}
