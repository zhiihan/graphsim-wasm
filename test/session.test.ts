import { beforeAll, describe, expect, it } from "vitest";
import { initGraphSim } from "../src/core/graphsim";
import { ClusterState } from "../src/core/clusterState";
import { canonicalStabilizers } from "../src/core/stabilizer";
import { Session } from "../src/app/session";

beforeAll(async () => {
  await initGraphSim();
});

function lineSession(n: number) {
  const s = new Session();
  s.loadText(`ADD_NODE ${[...Array(n).keys()].join(" ")}\nCZ ${[...Array(n - 1).keys()].flatMap((i) => [i, i + 1]).join(" ")}`);
  return s;
}

describe("Session", () => {
  it("applies gates and logs them in the text format", () => {
    const s = lineSession(3);
    expect(s.apply({ kind: "single", gate: "H" }, [0, 2]).ok).toBe(true);
    expect(s.log.at(-1)).toBe("H 0 2");
  });

  it("replaying the move log reproduces the state", () => {
    const s = lineSession(4);
    s.apply({ kind: "single", gate: "S" }, [1]);
    s.apply({ kind: "pair", gate: "CX" }, [3, 0]);
    s.apply({ kind: "edges", action: "toggle" }, [0, 2]);
    s.apply({ kind: "measure", basis: "X", force: 1 }, [2]);
    s.apply({ kind: "addNode" }, [0, 1]);
    s.apply({ kind: "duplicate" }, [3, 4]);
    s.apply({ kind: "removeNodes" }, [1]);
    const replay = ClusterState.fromString(s.log.join("\n"));
    expect(canonicalStabilizers(replay.stabilizers)).toEqual(canonicalStabilizers(s.state.stabilizers));
    expect(s.positions.length).toBe(s.state.numNodes);
  });

  it("pairs follow selection order", () => {
    const s = lineSession(2);
    s.apply({ kind: "pair", gate: "CX" }, [1, 0]);
    expect(s.log.at(-1)).toBe("CX 1 0");
    expect(s.apply({ kind: "pair", gate: "CZ" }, [0]).ok).toBe(false);
  });

  it("undo and redo restore state, positions and log", () => {
    const s = lineSession(3);
    const before = s.state.stabilizers;
    s.apply({ kind: "removeNodes" }, [0]);
    expect(s.state.numNodes).toBe(2);
    s.undo();
    expect(s.state.stabilizers).toEqual(before);
    expect(s.positions.length).toBe(3);
    s.redo();
    expect(s.state.numNodes).toBe(2);
  });

  it("failed operations change nothing and add no undo step", () => {
    const s = lineSession(3);
    const log = [...s.log];
    const r = s.apply({ kind: "fusion", type: "XXZZ", mode: "success", force: 0 }, [0, 1, 2]);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/even/);
    expect(s.log).toEqual(log);
    s.undo(); // undoes the load, not the failed op
    expect(s.state.numNodes).toBe(0);
  });

  it("edge operations use selected edges when no qubits are selected", () => {
    const s = lineSession(3);
    s.apply({ kind: "edges", action: "remove" }, [], [[0, 1]]);
    expect(s.state.adjacencyList).toEqual([[], [2], [1]]);
  });

  it("loads JSON with positions and exports them back", () => {
    const s = lineSession(3);
    s.setPosition(1, { x: 7, y: 9 });
    const json = JSON.stringify(s.toJSON());
    const t = new Session();
    expect(t.loadText(json).ok).toBe(true);
    expect(t.positions[1]).toEqual({ x: 7, y: 9 });
    expect(t.state.equals(s.state)).toBe(true);
  });

  it("reports load errors without changing the session", () => {
    const s = lineSession(2);
    const r = s.loadText("ADD_NODE 0\nBOGUS 1");
    expect(r.ok).toBe(false);
    expect(s.state.numNodes).toBe(2);
  });
});

describe("Session styles and labels", () => {
  it("starts with the starter styles and no styled qubits", () => {
    const s = lineSession(3);
    expect(s.styles.map((x) => x.id)).toEqual(["input", "output", "ancilla"]);
    expect(s.styleOf).toEqual([null, null, null]);
    expect(s.labelOf).toEqual([null, null, null]);
  });

  it("assigns styles and labels without touching the move log", () => {
    const s = lineSession(3);
    const log = [...s.log];
    expect(s.assignStyle([0, 2], "input").ok).toBe(true);
    expect(s.setLabel([1], " q{i} ").ok).toBe(true);
    expect(s.styleOf).toEqual(["input", null, "input"]);
    expect(s.labelOf).toEqual([null, "q{i}", null]);
    expect(s.log).toEqual(log);
    expect(s.assignStyle([0], "nope").ok).toBe(false);
    expect(s.assignStyle([], "input").ok).toBe(false);
    expect(s.setLabel([1], "   ").ok).toBe(true);
    expect(s.labelOf[1]).toBeNull();
  });

  it("follows qubits through add, remove and duplicate", () => {
    const s = lineSession(4);
    s.assignStyle([1], "output");
    s.setLabel([3], "out");
    s.apply({ kind: "removeNodes" }, [0]);
    expect(s.styleOf).toEqual(["output", null, null]);
    expect(s.labelOf).toEqual([null, null, "out"]);
    s.apply({ kind: "duplicate" }, [0, 2]);
    expect(s.styleOf).toEqual(["output", null, null, "output", null]);
    expect(s.labelOf).toEqual([null, null, "out", null, "out"]);
    s.apply({ kind: "addNode" }, []);
    expect(s.styleOf.length).toBe(s.state.numNodes);
    expect(s.labelOf.at(-1)).toBeNull();
  });

  it("undoes and redoes style changes", () => {
    const s = lineSession(2);
    s.assignStyle([0], "ancilla");
    s.updateStyle("ancilla", { name: "Helper", fill: "#FF0000" });
    expect(s.styleById("ancilla")).toMatchObject({ name: "Helper", fill: "#ff0000" });
    s.undo();
    expect(s.styleById("ancilla")).toMatchObject({ name: "Ancilla", fill: null });
    s.undo();
    expect(s.styleOf[0]).toBeNull();
    s.redo();
    expect(s.styleOf[0]).toBe("ancilla");
  });

  it("adds and deletes styles; deleting unassigns its qubits", () => {
    const s = lineSession(3);
    const r = s.addStyle({ name: "Input", shape: "star" });
    expect(r.ok && r.id).toBeTruthy();
    expect(s.styleById(r.id)).toMatchObject({ name: "Input 2", shape: "star", fill: null });
    s.assignStyle([0, 1], r.id!);
    expect(s.qubitsWithStyle(r.id!)).toEqual([0, 1]);
    s.deleteStyle(r.id!);
    expect(s.styleOf).toEqual([null, null, null]);
    expect(s.updateStyle("input", { shape: "blob" as never }).ok).toBe(false);
  });

  it("round-trips styles and labels through JSON", () => {
    const s = lineSession(3);
    expect(s.toJSON().attrs).toBeNull(); // nothing used: same JSON as before
    s.updateStyle("output", { label: "out", outline: "dotted" });
    s.assignStyle([2], "output");
    s.setLabel([0], "a₁");
    const json = s.toJSON();
    expect(json.nodes[2].data).toMatchObject({ style: "output" });
    expect(json.nodes[0].data).toMatchObject({ label: "a₁" });
    const t = new Session();
    expect(t.loadText(JSON.stringify(json)).ok).toBe(true);
    expect(t.styleOf).toEqual([null, null, "output"]);
    expect(t.labelOf).toEqual(["a₁", null, null]);
    expect(t.styleById("output")).toMatchObject({ label: "out", outline: "dotted" });
  });

  it("drops unknown style ids when loading", () => {
    const s = lineSession(2);
    const json = s.toJSON() as any;
    json.nodes[0].data.style = "ghost";
    json.nodes[1].data.style = "input";
    const t = new Session();
    t.loadText(JSON.stringify(json));
    expect(t.styleOf).toEqual([null, "input"]);
  });

  it("scripts and reset start with the starter styles", () => {
    const s = lineSession(2);
    s.deleteStyle("input");
    s.reset();
    expect(s.styles.map((x) => x.id)).toEqual(["input", "output", "ancilla"]);
  });
});

describe("Session.toCSV", () => {
  it("writes one row per qubit with VOP, neighbours and stabilizer", () => {
    const s = lineSession(3);
    const lines = s.toCSV().split("\r\n");
    expect(lines[0]).toBe("Qubit,VOP,Neighbors,Stabilizer");
    expect(lines).toHaveLength(5);
    expect(lines.at(-1)).toBe("");
    const vops = s.state.vertexOperators;
    const stabs = s.state.stabilizers;
    expect(lines[1]).toBe(`0,${vops[0]},1,${stabs[0]}`);
    expect(lines[2]).toBe(`1,${vops[1]},0 2,${stabs[1]}`);
  });
});
