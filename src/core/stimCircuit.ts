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

import { graphsim } from "./graphsim";
import { ClusterState, MAX_QUBITS } from "./clusterState";
import repetitionMemory from "../examples/stim/repetition_code-memory.stim?raw";
import rotatedMemoryX from "../examples/stim/surface_code-rotated_memory_x.stim?raw";
import rotatedMemoryZ from "../examples/stim/surface_code-rotated_memory_z.stim?raw";
import unrotatedMemoryX from "../examples/stim/surface_code-unrotated_memory_x.stim?raw";
import unrotatedMemoryZ from "../examples/stim/surface_code-unrotated_memory_z.stim?raw";
import colorMemoryXYZ from "../examples/stim/color_code-memory_xyz.stim?raw";
import steane from "../examples/stim/steane_code.stim?raw";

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

export interface CircuitStep {
  /** One line of Stim text, e.g. "CX 0 1" or "MPP X0*X1". */
  text: string;
  /** Number of TICKs before this step (its layer). */
  tick: number;
  /** The qubits it acts on. */
  qubits: number[];
  /** How many measurement results it records. */
  measurements: number;
}

export interface CircuitOptions {
  /** Keep noise channels and measurement flips (default true). */
  noise?: boolean;
}

/** A Stim circuit split into steps. */
export interface SteppedCircuit {
  /** The canonical text GraphSim printed. */
  text: string;
  numQubits: number;
  numMeasurements: number;
  /** Whether the circuit has noise (whether or not it was kept). */
  hasNoise: boolean;
  steps: CircuitStep[];
  /** lines[i] is the text that goes before step i (annotations); lines[steps.length] the tail. */
  before: string[];
  /** Number of TICKs in the whole circuit. */
  ticks: number;
  /** (x, y) from QUBIT_COORDS (after SHIFT_COORDS), where given. */
  coords: ({ x: number; y: number } | null)[];
}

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

  const push = (text: string, qubits: number[], measurements: number) => {
    if (steps.length >= MAX_STEPS) throw new Error(`The circuit has more than ${MAX_STEPS} steps`);
    before.push(pending.join("\n"));
    pending = [];
    steps.push({ text, tick, qubits, measurements });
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
    if (p.name === "MPP") {
      for (const prod of products(p.targets)) push(format(p, [prod.join("*")], args), prod.map(qubitOf).filter((q) => q !== null), 1);
    } else if (p.name === "E" || p.name === "ELSE_CORRELATED_ERROR") {
      // A correlated error is one event on all its targets.
      push(format(p, p.targets, args), p.targets.map(qubitOf).filter((q) => q !== null), 0);
    } else if (PAIR_GATES.has(p.name)) {
      for (let i = 0; i + 1 < p.targets.length; i += 2) {
        const pair = p.targets.slice(i, i + 2);
        push(format(p, pair, args), pair.map(qubitOf).filter((q) => q !== null), measures ? 1 : 0);
      }
    } else if (p.targets.length === 0) {
      push(format(p, [], args), [], 0);
    } else {
      for (const t of p.targets) push(format(p, [t], args), [qubitOf(t)].filter((q) => q !== null), measures ? 1 : 0);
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

export interface StepResult {
  state: ClusterState;
  /** Measurement results recorded so far, in order. */
  measurements: number[];
}

/**
 * Run one shot of the circuit cut after `count` steps (0 = the start, every
 * qubit in |0>), and return the graph state it leaves.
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
      return { state: ClusterState.fromRegister(reg), measurements: Array.from(shot.measurements as ArrayLike<number>, Number) };
    } finally {
      shot.delete();
    }
  } finally {
    c.delete();
  }
}

/** Step positions for "step by layer": for each layer (TICK), the number of steps up to its end. */
export function layerEnds(circuit: SteppedCircuit): number[] {
  const ends: number[] = [0];
  circuit.steps.forEach((s, i) => {
    ends[s.tick + 1] = i + 1;
  });
  // Layers with no gates end where the previous one did.
  for (let i = 1; i < ends.length; i++) ends[i] ??= ends[i - 1];
  // Keep only positions that differ, so each slider position changes something.
  return ends.filter((e, i) => i === 0 || e !== ends[i - 1]);
}

/**
 * Examples for the import dialog: Stim's own generated circuits
 * (stim.Circuit.generated, distance 3, 3 rounds, noise 0.001), as written by
 * Stim 1.16. Each file starts with the call that made it. The Steane code,
 * which Stim doesn't generate, is written out by hand (checked with Stim).
 */
export const STIM_EXAMPLES: Record<string, string> = {
  "Repetition code (memory)": repetitionMemory,
  "Rotated surface code (memory X)": rotatedMemoryX,
  "Rotated surface code (memory Z)": rotatedMemoryZ,
  "Unrotated surface code (memory X)": unrotatedMemoryX,
  "Unrotated surface code (memory Z)": unrotatedMemoryZ,
  "Colour code (memory XYZ)": colorMemoryXYZ,
  "Steane code [[7,1,3]]": steane,
};
