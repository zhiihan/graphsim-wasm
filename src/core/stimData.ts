// Stim circuits as plain data: the steps a circuit is split into, and the
// examples. No WebAssembly here, so the page can use it; stimCircuit.ts parses
// and runs circuits in the worker.

import repetitionMemory from "../examples/stim/repetition_code-memory.stim?raw";
import rotatedMemoryX from "../examples/stim/surface_code-rotated_memory_x.stim?raw";
import rotatedMemoryZ from "../examples/stim/surface_code-rotated_memory_z.stim?raw";
import unrotatedMemoryX from "../examples/stim/surface_code-unrotated_memory_x.stim?raw";
import unrotatedMemoryZ from "../examples/stim/surface_code-unrotated_memory_z.stim?raw";
import colorMemoryXYZ from "../examples/stim/color_code-memory_xyz.stim?raw";
import steane from "../examples/stim/steane_code.stim?raw";
import type { QubitNoise } from "./noiseChannels";

export interface CircuitStep {
  /** One line of Stim text, e.g. "CX 0 1" or "MPP X0*X1". */
  text: string;
  /** Number of TICKs before this step (its layer). */
  tick: number;
  /** The qubits it acts on. */
  qubits: number[];
  /** How many measurement results it records. */
  measurements: number;
  /** What its noise does to each of `qubits` (noise channels and noisy measurements), when it has any. */
  noise?: QubitNoise[];
}

/** One noise event of a shot, placed on the step that fired it. */
export interface StepNoise {
  /** Index into SteppedCircuit.steps. */
  step: number;
  gate: string;
  qubits: number[];
  /** One Pauli per qubit (e.g. "XZ"); empty for a flipped measurement result. */
  paulis: string;
  /** The record entry it wrote (a herald bit) or flipped, or null for Pauli noise. */
  measurement: number | null;
}

/** What noise did in one shot, up to a step. */
export interface ShotNoise {
  /** Per result: one of its qubits was lost (GraphSim's erased flags). */
  erased: number[];
  /** Per result: noise flipped it (a measurement flip, or Pauli noise that anticommutes with it). */
  flipped: number[];
  /** Per qubit, the Pauli noise the state carries: "I", "X", "Y" or "Z". */
  frame: string;
  /** Qubits lost since their last reset. */
  lost: number[];
  /** The noise that fired, in order. */
  noise: StepNoise[];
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
