import { beforeAll, describe, expect, it } from "vitest";
import { initGraphSim } from "../src/core/graphsim";
import { ClusterState } from "../src/core/clusterState";
import { codeInfo, distanceLimit, encoderCircuit, lcCompare, support } from "../src/core/graphCode";
import { canonicalStabilizers } from "../src/core/stabilizer";
import { Session } from "../src/app/session";
import { SessionHost } from "../src/app/sessionHost";
import { pythonScript } from "../src/app/sessionData";

beforeAll(async () => {
  await initGraphSim();
});

const PENTAGON: [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 0],
];

const pentagon = () => ClusterState.fromGraph(5, PENTAGON);

describe("graph codes", () => {
  it("reads the pentagon code off the graph", () => {
    const info = codeInfo(pentagon(), 0);
    expect(info).toMatchObject({ input: 0, n: 4, k: 1, qubits: [1, 2, 3, 4], distance: 2 });
    expect(info.stabilizers).toHaveLength(3);
    expect(info.logicalX).toHaveLength(1);
    expect(info.logicalZ).toHaveLength(1);
    expect(info.minWeightLogical!.replace(/[+\-I]/g, "")).toHaveLength(2);
  });

  it("refuses an input that is not entangled with the rest", () => {
    const s = ClusterState.fromGraph(3, [[1, 2]]);
    expect(() => codeInfo(s, 0)).toThrow(/entangled/);
    expect(() => codeInfo(s, 7)).toThrow(/not in the graph/);
  });

  it("maps a Pauli string onto the code qubits", () => {
    expect([...support("+XIZY", [1, 2, 3, 4])]).toEqual([
      [1, "X"],
      [3, "Z"],
      [4, "Y"],
    ]);
    expect([...support("-iZ", [7])]).toEqual([[7, "Z"]]);
  });

  it("caps the distance search on large codes", () => {
    expect(distanceLimit(4)).toBe(4);
    expect(distanceLimit(30)).toBeGreaterThanOrEqual(4);
    expect(distanceLimit(1000)).toBeLessThanOrEqual(2);
    expect(distanceLimit(1)).toBe(1);
  });

  it("writes the encoder circuit", () => {
    const text = encoderCircuit(pentagon(), 0);
    expect(text).toMatch(/MX 0/);
  });
});

describe("LC equivalence", () => {
  it("finds the local Cliffords after a local complementation", () => {
    const a = pentagon();
    const b = a.copy();
    b.localComplementation(2);
    const cmp = lcCompare(a, b);
    expect(cmp.equivalent).toBe(true);
    for (const [q, name] of cmp.ops!.entries()) a.applyVOP(q, name);
    expect(canonicalStabilizers(a.stabilizers)).toEqual(canonicalStabilizers(b.stabilizers));
  });

  it("finds local complementations that give the reference's graph", () => {
    const a = pentagon();
    const b = a.copy();
    for (const v of [2, 0, 3]) b.localComplementation(v);
    const cmp = lcCompare(a, b);
    expect(cmp.sequence!.length).toBeLessThanOrEqual(10);
    const c = a.copy();
    for (const v of cmp.sequence!) c.localComplementationRewrite(v);
    expect(c.edges()).toEqual(b.edges());
    for (const [q, name] of cmp.remaining!.entries()) c.applyVOP(q, name);
    expect(canonicalStabilizers(c.stabilizers)).toEqual(canonicalStabilizers(b.stabilizers));
  });

  it("tells inequivalent states and sizes apart", () => {
    const line = ClusterState.fromGraph(5, [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
    ]);
    expect(lcCompare(pentagon(), line)).toEqual({ sameSize: true, equivalent: false, ops: null, sequence: null, remaining: null });
    expect(lcCompare(pentagon(), ClusterState.fromGraph(4, [])).sameSize).toBe(false);
  });
});

function pentagonSession() {
  const s = new Session();
  s.loadText("ADD_NODE 0 1 2 3 4\nCZ 0 1 1 2 2 3 3 4 4 0");
  return s;
}

describe("Session codes and LC", () => {
  it("keeps the code input through undo and removal", () => {
    const s = pentagonSession();
    expect(s.codeInfo()).toEqual({ info: null });
    expect(s.setCodeInput(3).ok).toBe(true);
    expect(s.codeInfo().info?.qubits).toEqual([0, 1, 2, 4]);
    expect(s.setCodeInput(3).ok).toBe(false);
    s.apply({ kind: "removeNodes" }, [1]);
    expect(s.codeInput).toBe(2);
    s.undo();
    expect(s.codeInput).toBe(3);
    s.undo();
    expect(s.codeInput).toBe(null);
    s.redo();
    s.apply({ kind: "removeNodes" }, [3]);
    expect(s.codeInput).toBe(null);
  });

  it("reports why a qubit can't be the input", () => {
    const s = new Session();
    s.load(ClusterState.fromGraph(3, [[1, 2]]));
    s.setCodeInput(0);
    expect(s.codeInfo()).toMatchObject({ info: null, error: expect.stringMatching(/entangled/) });
  });

  it("applies the local Cliffords to the reference and logs a replayable VOP line", () => {
    const s = pentagonSession();
    expect(s.lcCompare()).toBe(null);
    expect(s.applyLcOperation().ok).toBe(false);
    s.pinReference();
    s.apply({ kind: "single", gate: "LC" }, [2]);
    s.apply({ kind: "single", gate: "H" }, [0]);
    const before = s.lcCompare()!;
    expect(before.equivalent).toBe(true);
    const r = s.applyLcOperation();
    expect(r.ok).toBe(true);
    expect(s.log.some((l) => /^VOP\[[IXYZ][A-F]\] /.test(l))).toBe(true);
    expect(s.lcCompare()!.ops!.every((o) => o === "IA")).toBe(true);
    const replay = ClusterState.fromString(s.log.join("\n"));
    expect(canonicalStabilizers(replay.stabilizers)).toEqual(canonicalStabilizers(s.state.stabilizers));
    expect(canonicalStabilizers(s.state.stabilizers)).toEqual(canonicalStabilizers(pentagon().stabilizers));
    expect(s.clearReference().ok).toBe(true);
    expect(s.lcCompare()).toBe(null);
  });

  it("steps to the reference one local complementation at a time", () => {
    const s = pentagonSession();
    s.apply({ kind: "single", gate: "LC" }, [1]);
    s.apply({ kind: "single", gate: "LC" }, [3]);
    s.pinReference();
    const target = s.state.copy();
    s.undo();
    s.undo();
    const { sequence } = s.lcCompare()!;
    expect(sequence!.length).toBeGreaterThan(0);
    let steps = 0;
    while (s.lcCompare()!.sequence!.length || s.lcCompare()!.remaining!.some((o) => o !== "IA")) {
      expect(s.applyLcOperation(true).ok).toBe(true);
      expect(++steps).toBeLessThanOrEqual(sequence!.length + 1);
    }
    expect(s.state.edges()).toEqual(target.edges());
    expect(canonicalStabilizers(s.state.stabilizers)).toEqual(canonicalStabilizers(target.stabilizers));
    expect(s.log.filter((l) => l.startsWith("LCR ")).length).toBe(sequence!.length);
    // The log replays to the same state.
    const replay = ClusterState.fromString(s.log.join("\n"));
    expect(canonicalStabilizers(replay.stabilizers)).toEqual(canonicalStabilizers(s.state.stabilizers));
  });

  it("sends the code input and LC pin in the meta view", () => {
    const h = new SessionHost();
    h.handle({ id: 1, method: "loadText", args: ["ADD_NODE 0 1 2\nCZ 0 1 1 2 2 0"] });
    const r = h.handle({ id: 2, method: "setCodeInput", args: [1] })!;
    expect(r.meta?.codeInput).toBe(1);
    expect(h.handle({ id: 3, method: "pinReference", args: [] })!.meta?.lcPinned).toBe(true);
    const info = h.handle({ id: 4, method: "codeInfo", args: [] })!.value as { info: { n: number } };
    expect(info.info.n).toBe(2);
    expect(h.handle({ id: 5, method: "lcCompare", args: [] })!.value).toMatchObject({ equivalent: true });
  });
});

describe("Python export", () => {
  it("adds the graph code when an input is set", () => {
    const py = pythonScript(["IA", "IA"], [[0, 1]], 1);
    expect(py).toContain("code = graphsim.GraphCode(gr, [1])");
    expect(pythonScript(["IA"], [])).not.toContain("GraphCode");
  });
});

describe("VOP command", () => {
  it("multiplies a vertex operator onto qubits", () => {
    const s = ClusterState.fromString("ADD_NODE 0 1\nVOP[YC] 0 1");
    expect(s.vertexOperators).toEqual(["YC", "YC"]);
    expect(() => ClusterState.fromString("ADD_NODE 0\nVOP[QQ] 0")).toThrow(/VOP needs a name/);
  });

  it("makes a code from chosen qubits, numbered as in the graph", () => {
    const s = new Session();
    // A pentagon on 0-4 and an extra qubit 5 joined to 0.
    s.loadText("ADD_NODE 0 1 2 3 4 5\nCZ 0 1 1 2 2 3 3 4 4 0 0 5");
    expect(s.setCodeQubits([3, 0, 1, 2, 4]).ok).toBe(true);
    expect(s.codeInput).toBe(3); // the first chosen
    expect(s.codeQubits).toEqual([0, 1, 2, 3, 4]);
    const r = s.codeInfo();
    expect(r.info).toMatchObject({ n: 4, k: 1, distance: 2, input: 3, qubits: [0, 1, 2, 4] });
    expect(r.leaving).toBe(1);
    // The loss decoder reports the graph's qubit numbers.
    expect(s.lossStart("Z").ok).toBe(true);
    const next = s.lossRun!.decoding.next!;
    expect([0, 1, 2, 4]).toContain(next.qubit);
    s.lossStop();
    // Removing a qubit renumbers; a new input outside the chosen ones goes back to the whole graph.
    s.apply({ kind: "removeNodes" }, [5]);
    expect(s.codeQubits).toEqual([0, 1, 2, 3, 4]);
    s.undo();
    s.setCodeInput(5);
    expect(s.codeQubits).toBe(null);
    s.undo();
    expect(s.codeQubits).toEqual([0, 1, 2, 3, 4]);
    expect(s.setCodeQubits([1]).ok).toBe(false);
    expect(s.setCodeQubits(null).ok).toBe(true);
    expect(s.codeQubits).toBe(null);
  });

  it("compares two groups and steps the first into the second", () => {
    const s = new Session();
    // A line 0-1-2-3 and, apart, a square on 4-7 (a pivot of the line).
    s.loadText("ADD_NODE 0 1 2 3 4 5 6 7\nCZ 0 1 1 2 2 3 4 6 4 7 5 6 5 7");
    const a = s.group([0, 1, 2, 3], "A").id!;
    const b = s.group([4, 5, 6, 7], "B").id!;
    expect(s.setLcGroups(a, b).ok).toBe(true);
    const c = s.lcCompare()!;
    expect(c.equivalent).toBe(true);
    expect(c.sequence!.every((q) => q < 4)).toBe(true);
    expect(s.applyLcOperation().ok).toBe(true);
    const sub = (qs: number[]) => s.state.subgraph(qs);
    expect(sub([0, 1, 2, 3]).edges()).toEqual(sub([4, 5, 6, 7]).edges());
    expect(canonicalStabilizers(sub([0, 1, 2, 3]).stabilizers)).toEqual(canonicalStabilizers(sub([4, 5, 6, 7]).stabilizers));
    // A group joined to the rest can't be stepped.
    s.apply({ kind: "pair", gate: "CZ" }, [3, 4]);
    expect(s.lcCompare()!.error).toMatch(/edges to other qubits/);
    expect(s.clearReference().ok).toBe(true);
    expect(s.lcCompare()).toBe(null);
  });
});

