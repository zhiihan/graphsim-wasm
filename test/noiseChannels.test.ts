import { beforeAll, describe, expect, it } from "vitest";
import { initGraphSim } from "../src/core/graphsim";
import { stepCircuit } from "../src/core/stimCircuit";
import { expectedPerShot, noiseBudget, percent, stepNoise, total } from "../src/core/noiseChannels";

beforeAll(async () => {
  await initGraphSim();
});

describe("stepNoise", () => {
  it("reads single-qubit channels", () => {
    expect(stepNoise("X_ERROR", [0.1], ["0"], [0])).toEqual([{ X: 0.1, Y: 0, Z: 0, loss: 0, flip: 0 }]);
    const [d] = stepNoise("DEPOLARIZE1", [0.03], ["2"], [2])!;
    expect([d.X, d.Y, d.Z]).toEqual([0.01, 0.01, 0.01]);
    expect(stepNoise("PAULI_CHANNEL_1", [0.1, 0.2, 0.3], ["0"], [0])![0]).toMatchObject({ X: 0.1, Y: 0.2, Z: 0.3 });
    expect(stepNoise("HERALDED_ERASE", [0.05], ["4"], [4])![0].loss).toBe(0.05);
    expect(stepNoise("HERALDED_PAULI_CHANNEL_1", [0.1, 0.01, 0.02, 0.03], ["0"], [0])![0]).toMatchObject({ X: 0.01, Y: 0.02, Z: 0.03, heralded: true });
  });

  it("gives two-qubit channels as each qubit's marginal", () => {
    const dep = stepNoise("DEPOLARIZE2", [0.15], ["0", "1"], [0, 1])!;
    for (const n of dep) {
      expect(n.X).toBeCloseTo(0.04);
      expect(total(n)).toBeCloseTo(0.12); // 12 of the 15 Paulis touch each qubit.
    }
    // Only XZ (index 6) and IY (index 1).
    const args = Array(15).fill(0);
    args[6] = 0.1;
    args[1] = 0.2;
    const [a, b] = stepNoise("PAULI_CHANNEL_2", args, ["0", "1"], [0, 1])!;
    expect(a).toMatchObject({ X: 0.1, Y: 0, Z: 0 });
    expect(b).toMatchObject({ X: 0, Y: 0.2, Z: 0.1 });
  });

  it("reads correlated errors and noisy measurements", () => {
    const e = stepNoise("E", [0.2], ["X1", "Z2"], [1, 2])!;
    expect(e.map((n) => [n.X, n.Z])).toEqual([
      [0.2, 0],
      [0, 0.2],
    ]);
    expect(stepNoise("ELSE_CORRELATED_ERROR", [0.1], ["Y0"], [0])![0]).toMatchObject({ Y: 0.1, conditional: true });
    expect(stepNoise("M", [0.01], ["0"], [0])![0].flip).toBe(0.01);
    expect(stepNoise("M", [], ["0"], [0])).toBeNull();
    expect(stepNoise("H", [], ["0"], [0])).toBeNull();
  });
});

describe("noise in a stepped circuit", () => {
  const text = "H 0\nDEPOLARIZE1(0.03) 0 1\nCX 0 1\nDEPOLARIZE2(0.15) 0 1\nHERALDED_ERASE(0.05) 1\nMXX(0.01) 0 1\nM(0.02) 0";

  it("attaches each step's channel", () => {
    const c = stepCircuit(text);
    const noisy = c.steps.filter((s) => s.noise);
    expect(noisy.map((s) => s.text.split(" ")[0])).toEqual(["DEPOLARIZE1(0.03)", "DEPOLARIZE1(0.03)", "DEPOLARIZE2(0.15)", "HERALDED_ERASE(0.05)", "MXX(0.01)", "M(0.02)"]);
    expect(c.steps[0].noise).toBeUndefined();
    expect(stepCircuit(text, { noise: false }).steps.some((s) => s.noise)).toBe(false);
  });

  it("adds up a per-qubit budget and the errors per shot", () => {
    const c = stepCircuit(text);
    const [q0, q1] = noiseBudget(c.numQubits, c.steps);
    expect(q0.X).toBeCloseTo(0.01 + 0.04);
    expect(q1.loss).toBeCloseTo(0.05);
    expect(q0.flip).toBeCloseTo(0.03);
    expect(q1.flip).toBeCloseTo(0.01);
    const shot = expectedPerShot(c.steps);
    expect(shot.flip).toBeCloseTo(0.03); // MXX's flip counts once.
    expect(shot.X).toBeCloseTo(2 * 0.05);
  });

  it("prints probabilities briefly", () => {
    expect(percent(0)).toBe("0");
    expect(percent(0.0003333)).toBe("0.033%");
    expect(percent(0.015)).toBe("1.5%");
    expect(percent(0.5)).toBe("50%");
  });
});
