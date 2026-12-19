import { beforeAll, describe, expect, it } from "vitest";
import { initGraphSim } from "../src/core/graphsim";
import { ClusterState } from "../src/core/clusterState";
import { STIM_EXAMPLES, layerEnds, prefixText, runSteps, stepCircuit } from "../src/core/stimCircuit";

beforeAll(async () => {
  await initGraphSim();
});

describe("stepCircuit", () => {
  it("splits instructions into one step per gate", () => {
    const c = stepCircuit("h 0 1\nCNOT 0 1 1 2\nMPP X0*X1 Z2\nM 0 !1");
    expect(c.steps.map((s) => s.text)).toEqual(["H 0", "H 1", "CX 0 1", "CX 1 2", "MPP X0*X1", "MPP Z2", "M 0", "M !1"]);
    expect(c.steps[4].qubits).toEqual([0, 1]);
    expect(c.numQubits).toBe(3);
    expect(c.steps.reduce((n, s) => n + s.measurements, 0)).toBe(c.numMeasurements);
  });

  it("unrolls REPEAT blocks and counts layers", () => {
    const c = stepCircuit("REPEAT 3 {\n  H 0\n  TICK\n  M 0\n  DETECTOR rec[-1]\n}");
    expect(c.steps.map((s) => s.text)).toEqual(["H 0", "M 0", "H 0", "M 0", "H 0", "M 0"]);
    expect(c.steps.map((s) => s.tick)).toEqual([0, 1, 1, 2, 2, 3]);
    expect(c.ticks).toBe(3);
    expect(layerEnds(c)).toEqual([0, 1, 3, 5, 6]);
  });

  it("reads qubit coordinates, with SHIFT_COORDS", () => {
    const c = stepCircuit("QUBIT_COORDS(1, 2) 0\nSHIFT_COORDS(10, 0)\nQUBIT_COORDS(0, 1) 1\nH 2");
    expect(c.coords).toEqual([{ x: 1, y: 2 }, { x: 10, y: 1 }, null]);
  });

  it("drops noise when asked, keeping heralds", () => {
    const text = "X_ERROR(0.5) 0\nM(0.1) 0\nHERALDED_ERASE(0.2) 0\nDETECTOR rec[-1] rec[-2]";
    expect(stepCircuit(text).hasNoise).toBe(true);
    const c = stepCircuit(text, { noise: false });
    expect(c.steps.map((s) => s.text)).toEqual(["M 0"]);
    // The full cut still parses: the herald keeps rec[-2] valid.
    expect(() => runSteps(c, 1, 1)).not.toThrow();
    expect(prefixText(c, 1)).toContain("HERALDED_ERASE(0) 0");
  });

  it("reports GraphSim's error for unsupported gates", () => {
    expect(() => stepCircuit("FOO 0")).toThrow(/not supported/);
  });

  it("runs every example to the end", () => {
    for (const text of Object.values(STIM_EXAMPLES)) {
      const c = stepCircuit(text);
      expect(c.steps.length).toBeGreaterThan(0);
      expect(c.coords.some(Boolean)).toBe(true);
      expect(runSteps(c, c.steps.length, 1).measurements).toHaveLength(c.numMeasurements);
    }
  });
});

describe("runSteps", () => {
  it("starts with every qubit in |0>", () => {
    const c = stepCircuit("H 0\nCX 0 1");
    const { state } = runSteps(c, 0, 1);
    expect(state.numNodes).toBe(2);
    expect(state.stabilizers).toEqual(["+ZI", "+IZ"]);
  });

  it("builds a Bell pair gate by gate", () => {
    const c = stepCircuit("H 0\nCX 0 1\nM 0 1");
    expect(runSteps(c, 1, 1).state.stabilizers).toEqual(["+XI", "+IZ"]);
    const bell = runSteps(c, 2, 1).state;
    expect(bell.edges()).toEqual([[0, 1]]);
    const fromGraph = ClusterState.fromGraph(2, [[0, 1]]);
    fromGraph.H(1);
    expect(bell.stabilizers.sort()).toEqual(fromGraph.stabilizers.sort());
  });

  it("keeps each measurement's outcome as later steps run", () => {
    const c = stepCircuit("H 0 1 2 3\nM 0 1 2 3\nH 0");
    for (const seed of [1, 2, 3, 4, 5]) {
      const all = runSteps(c, c.steps.length, seed).measurements;
      expect(all).toHaveLength(4);
      for (let k = 4; k <= 8; k++) expect(runSteps(c, k, seed).measurements).toEqual(all.slice(0, k - 4));
    }
  });

  it("clamps the step count", () => {
    const c = stepCircuit("H 0");
    expect(runSteps(c, 99, 1).state.stabilizers).toEqual(["+X"]);
    expect(runSteps(c, -3, 1).state.stabilizers).toEqual(["+Z"]);
  });
});

describe("Session.circuitStep", () => {
  const text = "QUBIT_COORDS(0, 0) 0\nQUBIT_COORDS(1, 0) 1\nH 0\nCX 0 1\nM 0 1";

  it("imports as one undo step, then steps without undo steps", async () => {
    const { Session } = await import("../src/app/session");
    const s = new Session();
    expect(s.circuitStep(text, true, 0, 1, "import").ok).toBe(true);
    expect(s.stepping).toBe(true);
    expect(s.positions).toEqual([{ x: 0, y: 0 }, { x: 80, y: 0 }]);
    const r = s.circuitStep(text, true, 2, 1, "show");
    expect(r.ok).toBe(true);
    expect(s.state.edges()).toEqual([[0, 1]]);
    expect(s.circuitStep(text, true, 4, 1, "show").measurements).toHaveLength(2);
    s.undo();
    expect(s.state.numNodes).toBe(0);
    expect(s.stepping).toBe(false);
  });

  it("brings the circuit back after an edit, keeping positions", async () => {
    const { Session } = await import("../src/app/session");
    const s = new Session();
    s.circuitStep(text, true, 0, 1, "import");
    s.setPosition(0, { x: 5, y: 5 });
    s.apply({ kind: "single", gate: "H" }, [0]);
    expect(s.stepping).toBe(false);
    expect(s.circuitStep(text, true, 2, 1, "show").ok).toBe(true);
    expect(s.stepping).toBe(true);
    expect(s.positions[0]).toEqual({ x: 5, y: 5 });
    s.apply({ kind: "addNode" }, []);
    expect(s.circuitStep(text, true, 1, 1, "show").ok).toBe(true);
    expect(s.state.numNodes).toBe(2);
  });

  it("reports invalid circuits", async () => {
    const { Session } = await import("../src/app/session");
    expect(new Session().circuitStep("FOO 0", true, 0, 1, "import").message).toMatch(/not supported/);
  });
});

describe("noise in a shot", () => {
  it("marks lost qubits, erased results and where each noise fired", () => {
    const c = stepCircuit("H 0 1 2\nCZ 0 1 1 2\nHERALDED_ERASE(1) 1\nX_ERROR(1) 0\nMPP X1*X2 Z1*Z2\nM 0");
    const r = runSteps(c, c.steps.length, 3);
    expect(r.lost).toEqual([1]);
    expect(r.erased).toEqual([0, 1, 1, 0]);
    expect(r.flipped).toEqual([0, 0, 0, 1]);
    expect(r.noise.map((n) => [n.step, n.gate, n.qubits])).toEqual([
      [5, "HERALDED_ERASE", [1]],
      [6, "X_ERROR", [0]],
    ]);
    // Right after the loss, the lost qubit is cut out of the graph.
    expect(runSteps(c, 6, 3).state.adjacencyList).toEqual([[], [], []]);
  });

  it("carries the Pauli frame to the step shown", () => {
    const c = stepCircuit("X_ERROR(1) 0\nCX 0 1\nM 1");
    expect(runSteps(c, 1, 1).frame).toBe("XI");
    expect(runSteps(c, 2, 1).frame).toBe("XX");
    expect(runSteps(c, 3, 1).flipped).toEqual([1]);
  });

  it("clears a loss on reset and moves it with SWAP", () => {
    const c = stepCircuit("HERALDED_ERASE(1) 0 1\nSWAP 1 2\nR 0");
    expect(runSteps(c, 2, 1).lost).toEqual([0, 1]);
    expect(runSteps(c, 3, 1).lost).toEqual([0, 2]);
    expect(runSteps(c, 4, 1).lost).toEqual([2]);
  });

  it("places measurement flips and correlated errors on their steps", () => {
    const c = stepCircuit("H 0\nE(1) X0 Z1\nM(1) 0 1\nMPP(1) X0*X1");
    const r = runSteps(c, c.steps.length, 1);
    expect(r.noise.map((n) => [n.step, n.gate, n.paulis, n.measurement])).toEqual([
      [1, "E", "XZ", null],
      [2, "M", "", 0],
      [3, "M", "", 1],
      [4, "MPP", "", 2],
    ]);
  });
});
