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
  it("finds local Cliffords, then local complementations, from one state to the other", () => {
    const a = pentagon();
    a.applyVOP(1, "XB");
    a.applyVOP(3, "YC");
    const b = pentagon();
    for (const v of [2, 0, 3]) b.localComplementation(v);
    b.applyVOP(0, "ZD");
    const cmp = lcCompare(a, b);
    expect(cmp.equivalent).toBe(true);
    expect(cmp.sequence!.length).toBeLessThanOrEqual(10);
    for (const [q, name] of cmp.cliffords!.entries()) a.applyVOP(q, name);
    expect(a.vertexOperators).toEqual(b.vertexOperators);
    for (const v of cmp.sequence!) a.localComplementation(v);
    expect(a.edges()).toEqual(b.edges());
    expect(canonicalStabilizers(a.stabilizers)).toEqual(canonicalStabilizers(b.stabilizers));
  });

  it("takes the complete graph to a star in one step", () => {
    const k4 = ClusterState.fromGraph(4, [
      [0, 1],
      [0, 2],
      [0, 3],
      [1, 2],
      [1, 3],
      [2, 3],
    ]);
    const star = ClusterState.fromGraph(4, [
      [0, 2],
      [1, 2],
      [2, 3],
    ]);
    const cmp = lcCompare(k4, star);
    expect(cmp.cliffords!.every((c) => c === "IA")).toBe(true);
    expect(cmp.sequence).toEqual([2]);
  });

  it("tells inequivalent states and sizes apart", () => {
    const line = ClusterState.fromGraph(5, [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
    ]);
    expect(lcCompare(pentagon(), line)).toEqual({ sameSize: true, equivalent: false, cliffords: null, sequence: null });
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
    // A code comes only from a group.
    expect(s.setCodeInput(3)).toMatchObject({ ok: false, message: expect.stringMatching(/group/) });
    const g = s.group([0, 1, 2, 3, 4], "P").id!;
    expect(s.setCodeGroup(g).ok).toBe(true);
    expect(s.codeInput).toBe(0); // the group's first qubit
    expect(s.groupById(g)?.name).toBe("Code 1");
    expect(s.setCodeInput(3).ok).toBe(true);
    expect(s.codeInfo().info?.qubits).toEqual([0, 1, 2, 4]);
    expect(s.setCodeInput(3).ok).toBe(false);
    s.apply({ kind: "removeNodes" }, [1]);
    expect(s.codeInput).toBe(2);
    expect(s.codeQubits).toEqual([0, 1, 2, 3]);
    s.undo();
    expect(s.codeInput).toBe(3);
    s.undo();
    expect(s.codeInput).toBe(0);
    s.undo();
    expect(s.codeInput).toBe(null);
    expect(s.codeGroup).toBe(null);
    s.redo();
    s.redo();
    // Removing the input moves it to the group's first qubit.
    s.apply({ kind: "removeNodes" }, [3]);
    expect(s.codeInput).toBe(0);
    // Ungrouping clears the code.
    s.ungroup([0, 1, 2, 3]);
    expect(s.codeGroup).toBe(null);
    expect(s.codeInput).toBe(null);
  });

  it("reports why a qubit can't be the input", () => {
    const s = new Session();
    s.load(ClusterState.fromGraph(3, [[1, 2]]));
    s.setCodeGroup(s.group([0, 1, 2]).id!);
    expect(s.codeInfo()).toMatchObject({ info: null, error: expect.stringMatching(/entangled/) });
  });

  it("steps group A into group B: local Cliffords first, then one local complementation at a time", () => {
    const s = new Session();
    // A pentagon on 0-4, and on 5-9 the same pentagon after local complementations and a Clifford.
    s.loadText("ADD_NODE 0 1 2 3 4 5 6 7 8 9\nCZ 0 1 1 2 2 3 3 4 4 0 5 6 6 7 7 8 8 9 9 5\nLC 6\nLC 8\nH 5");
    const a = s.group([0, 1, 2, 3, 4], "A").id!;
    const b = s.group([5, 6, 7, 8, 9], "B").id!;
    expect(s.lcCompare()).toBe(null);
    expect(s.applyLcOperation().ok).toBe(false);
    s.setLcGroups(a, b);
    const { sequence, cliffords } = s.lcCompare()!;
    expect(sequence!.length).toBeGreaterThan(0);
    expect(cliffords!.some((c) => c !== "IA")).toBe(true);
    // First step: the local Cliffords only.
    expect(s.applyLcOperation(true).ok).toBe(true);
    expect(s.lcCompare()!.cliffords!.every((c) => c === "IA")).toBe(true);
    expect(s.lcCompare()!.sequence).toEqual(sequence);
    let steps = 0;
    while (s.lcCompare()!.sequence!.length) {
      expect(s.applyLcOperation(true).ok).toBe(true);
      expect(++steps).toBeLessThanOrEqual(sequence!.length);
    }
    const sub = (qs: number[]) => s.state.subgraph(qs);
    expect(sub([0, 1, 2, 3, 4]).edges()).toEqual(sub([5, 6, 7, 8, 9]).edges());
    expect(canonicalStabilizers(sub([0, 1, 2, 3, 4]).stabilizers)).toEqual(canonicalStabilizers(sub([5, 6, 7, 8, 9]).stabilizers));
    expect(s.log.filter((l) => l.startsWith("LC ")).length).toBe(2 + sequence!.length);
    expect(s.log.some((l) => /^VOP\[[IXYZ][A-F]\] /.test(l))).toBe(true);
    // The log replays to the same state.
    const replay = ClusterState.fromString(s.log.join("\n"));
    expect(canonicalStabilizers(replay.stabilizers)).toEqual(canonicalStabilizers(s.state.stabilizers));
  });

  it("sends the code input and LC groups in the meta view", () => {
    const h = new SessionHost();
    h.handle({ id: 1, method: "loadText", args: ["ADD_NODE 0 1 2 3 4 5\nCZ 0 1 1 2 2 0 3 4 3 5"] });
    const ga = (h.handle({ id: 6, method: "group", args: [[0, 1, 2]] })!.value as { id: string }).id;
    const gb = (h.handle({ id: 7, method: "group", args: [[3, 4, 5]] })!.value as { id: string }).id;
    const r = h.handle({ id: 2, method: "setCodeGroup", args: [ga, 1] })!;
    expect(r.meta?.codeInput).toBe(1);
    expect(r.meta?.codeGroup).toBe(ga);
    expect(r.meta?.codeQubits).toEqual([0, 1, 2]);
    expect(h.handle({ id: 3, method: "setLcGroups", args: [ga, gb] })!.meta?.lcGroups).toEqual([ga, gb]);
    const info = h.handle({ id: 4, method: "codeInfo", args: [] })!.value as { info: { n: number } };
    expect(info.info.n).toBe(2);
    expect(h.handle({ id: 5, method: "lcCompare", args: [] })!.value).toMatchObject({ equivalent: true });
  });
});

describe("Python export", () => {
  it("adds the graph code when an input is set", () => {
    const py = pythonScript(["IA", "IA", "YC"], [[0, 1], [1, 2]], 2, [1, 2]);
    expect(py).toContain("code_qubits = [1, 2]");
    expect(py).toContain("code = graphsim.GraphCode(code_gr, [idx[2]])");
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
    const g = s.group([0, 1, 2, 3, 4]).id!;
    expect(s.setCodeGroup(g, 3).ok).toBe(true);
    expect(s.codeInput).toBe(3);
    expect(s.codeQubits).toEqual([0, 1, 2, 3, 4]);
    const r = s.codeInfo();
    expect(r.info).toMatchObject({ n: 4, k: 1, distance: 2, input: 3, qubits: [0, 1, 2, 4] });
    expect(r.leaving).toBe(1);
    // The loss decoder reports the graph's qubit numbers.
    expect(s.lossStart("Z").ok).toBe(true);
    const next = s.lossRun!.decoding.next!;
    expect([0, 1, 2, 4]).toContain(next.qubit);
    s.lossStop();
    // Removing a qubit outside the group keeps the code; the input must be in the group.
    s.apply({ kind: "removeNodes" }, [5]);
    expect(s.codeQubits).toEqual([0, 1, 2, 3, 4]);
    s.undo();
    expect(s.setCodeInput(5).ok).toBe(false);
    expect(s.setCodeGroup(s.group([5]).id!).ok).toBe(false); // needs two qubits
    expect(s.setCodeInput(null).ok).toBe(true);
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
  });
});


describe("Code from a right-clicked qubit", () => {
  it("makes the qubit's group the code and renames it Code i", () => {
    const s = new Session();
    s.loadText("ADD_NODE 0 1 2 3 4 5 6\nCZ 0 1 1 2 3 4 4 5");
    const a = s.group([0, 1, 2]).id!;
    const b = s.group([3, 4, 5]).id!;
    expect(s.setCodeInput(6)).toMatchObject({ ok: false, message: expect.stringMatching(/not in a group/) });
    expect(s.setCodeInput(1).ok).toBe(true);
    expect([s.codeGroup, s.codeInput]).toEqual([a, 1]);
    expect(s.groupById(a)?.name).toBe("Code 1");
    // Another qubit of the same group moves the input; the name stays.
    expect(s.setCodeInput(2).ok).toBe(true);
    expect([s.codeGroup, s.codeInput, s.groupById(a)?.name]).toEqual([a, 2, "Code 1"]);
    // A qubit of another group makes that group the code.
    expect(s.setCodeInput(4).ok).toBe(true);
    expect([s.codeGroup, s.codeInput, s.groupById(b)?.name]).toEqual([b, 4, "Code 2"]);
    // Undo restores the old code and the group's old name.
    s.undo();
    expect([s.codeGroup, s.codeInput, s.groupById(b)?.name]).toEqual([a, 2, "Group 2"]);
  });
});
