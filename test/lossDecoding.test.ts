import { beforeAll, describe, expect, it } from "vitest";
import { initGraphSim } from "../src/core/graphsim";
import { ClusterState } from "../src/core/clusterState";
import { breakEven, Decoder, lossDistanceLimit } from "../src/core/lossDecoding";
import { Session } from "../src/app/session";
import { SessionHost } from "../src/app/sessionHost";
import { lossPlot } from "../src/app/lossTab";

beforeAll(async () => {
  await initGraphSim();
});

const PENTAGON_TEXT = "ADD_NODE 0 1 2 3 4\nCZ 0 1 1 2 2 3 3 4 4 0";
const pentagon = () => ClusterState.fromString(PENTAGON_TEXT);

function pentagonSession() {
  const s = new Session();
  s.loadText(PENTAGON_TEXT);
  s.setCodeGroup(s.group([0, 1, 2, 3, 4]).id!);
  return s;
}

/** Exact success probability by walking the decision tree with decode(). */
function exact(dec: Decoder, eta: number, outcomes: boolean[] = []): number {
  const d = dec.decode(outcomes);
  if (d.finished) return d.success ? 1 : 0;
  return eta * exact(dec, eta, [...outcomes, true]) + (1 - eta) * exact(dec, eta, [...outcomes, false]);
}

describe("loss decoding", () => {
  it("reproduces the pentagon's success polynomials", () => {
    for (const basis of ["X", "Y", "Z", "arbitrary"] as const) {
      const dec = Decoder.create(pentagon(), 0, basis);
      const want = (eta: number) => (basis === "arbitrary" ? 4 * eta ** 3 - 3 * eta ** 4 : 2 * eta ** 2 - eta ** 4);
      for (const eta of [0.3, 0.7, 0.9]) expect(exact(dec, eta)).toBeCloseTo(want(eta), 12);
      expect(dec.lossDistance()).toBe(2);
      dec.dispose();
    }
  });

  it("finds the break-even point by interpolation", () => {
    const curve = Array.from({ length: 20 }, (_, i) => {
      const eta = (i + 1) / 20;
      return { eta, rate: 2 * eta ** 2 - eta ** 4 };
    });
    // 2 eta^2 - eta^4 = eta at eta = 0.618 (38.2% loss).
    expect(breakEven(curve)!).toBeCloseTo(0.618, 2);
    expect(breakEven([{ eta: 0.5, rate: 0.1 }, { eta: 1, rate: 1 }])).toBe(null);
  });

  it("caps the loss distance search", () => {
    expect(lossDistanceLimit(4)).toBe(4);
    expect(lossDistanceLimit(100)).toBe(2);
  });
});

describe("Session loss runs", () => {
  it("analyzes the pentagon by Monte Carlo", () => {
    const s = pentagonSession();
    const a = s.lossAnalyze("Z", [0.8, 0.8, 0.8, 0.8], 2000, 1);
    expect(a.n).toBe(4);
    expect(a.curve).toHaveLength(20);
    for (const p of a.curve) {
      const want = 2 * p.eta ** 2 - p.eta ** 4;
      expect(Math.abs(p.successes / p.shots - want)).toBeLessThan(0.05);
    }
    expect(a.breakEven!).toBeGreaterThan(0.55);
    expect(a.breakEven!).toBeLessThan(0.69);
    expect(a.lossDistance).toBe(2);
    expect(a.here.shots).toBe(8000);
    const ranked = s.lossAnalyze("arbitrary", [0.9, 0.5, 0.7, 0.6], 500, 2);
    expect(ranked.here.eta).toBeCloseTo(0.675, 10);
  });

  it("steps through a decoding and leaves the input in the right eigenstate", () => {
    for (const [basis, inputBasis] of [
      ["X", "Z"],
      ["Y", "Y"],
      ["Z", "X"],
    ] as const) {
      for (const lost of [[], [0]]) {
        const s = pentagonSession();
        expect(s.lossStart(basis).ok).toBe(true);
        let attempt = 0;
        while (!s.lossRun!.decoding.finished) {
          expect(s.lossStep(!lost.includes(attempt)).ok).toBe(true);
          attempt++;
        }
        const run = s.lossRun!;
        expect(run.decoding.success).toBe(true);
        const v = run.logicalOutcome;
        expect(v === 0 || v === 1).toBe(true);
        // The input is in an eigenstate: forcing either outcome gives v.
        for (const force of [0, 1] as const) expect(s.state.copy().measure(0, force, inputBasis)).toBe(v);
        // The move log replays (the # lines are comments).
        expect(s.log.filter((l) => /^M[XYZ] /.test(l)).length).toBe(run.decoding.measured.length);
      }
    }
  });

  it("ends the run on any other edit, and undoes a step", () => {
    const s = pentagonSession();
    s.lossStart("Z");
    s.lossStep(true);
    expect(s.lossRun!.outcomes).toEqual([true]);
    s.undo();
    expect(s.lossRun).toBe(null);
    s.lossStart("Z");
    s.apply({ kind: "single", gate: "H" }, [3]);
    expect(s.lossRun).toBe(null);
    expect(s.lossStep(true).ok).toBe(false);
  });

  it("replays a branch from the start", () => {
    const s = pentagonSession();
    s.lossStart("arbitrary");
    while (!s.lossRun!.decoding.finished) s.lossStep(true);
    const r = s.lossReplay([false, true]);
    expect(r.ok).toBe(true);
    expect(s.lossRun!.outcomes).toEqual([false, true]);
    expect(s.lossRun!.decoding.lost).toHaveLength(1);
  });

  it("decodes tree nodes with or without a run", () => {
    const s = pentagonSession();
    const [root, lost] = s.lossTree("X", null, [[], [false]]);
    expect(root.finished).toBe(false);
    expect(lost.lost).toHaveLength(1);
    expect(() => pentagonSession().lossTree("X", null, [[true, true, true, true, true, true]])).toThrow();
  });

  it("sends the run in the meta view", () => {
    const h = new SessionHost();
    h.handle({ id: 1, method: "loadText", args: [PENTAGON_TEXT] });
    const g = (h.handle({ id: 6, method: "group", args: [[0, 1, 2, 3, 4]] })!.value as { id: string }).id;
    h.handle({ id: 2, method: "setCodeGroup", args: [g] });
    const r = h.handle({ id: 3, method: "lossStart", args: ["Z", null] })!;
    expect(r.meta?.lossRun?.basis).toBe("Z");
    const step = h.handle({ id: 4, method: "lossStep", args: [false] })!;
    expect(step.meta?.lossRun?.outcomes).toEqual([false]);
    const a = h.handle({ id: 5, method: "lossAnalyze", args: ["Y", [1, 1, 1, 1], 50, 0] })!;
    expect((a.value as { curve: unknown[] }).curve).toHaveLength(20);
  });
});

describe("loss plot", () => {
  it("draws the curve, the diagonal and the break-even line", () => {
    const s = pentagonSession();
    const a = s.lossAnalyze("X", [0.8, 0.8, 0.8, 0.8], 200, 3);
    const svg = lossPlot(a, 0.8);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("<polyline");
    expect((svg.match(/<circle/g) ?? []).length).toBe(21);
    expect(svg).toContain("logical error rate");
    expect(svg).toContain("loss probability");
    expect(svg).toContain(a.breakEven === null ? "bare qubit" : "break-even");
  });
});
