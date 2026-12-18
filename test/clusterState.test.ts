import { beforeAll, describe, expect, it } from "vitest";
import { initGraphSim } from "../src/core/graphsim";
import { ClusterState } from "../src/core/clusterState";
import { canonicalStabilizers } from "../src/core/stabilizer";
import { parseOps } from "../src/core/parser";

beforeAll(async () => {
  await initGraphSim();
});

const line = (n: number) =>
  ClusterState.fromGraph(
    n,
    Array.from({ length: n - 1 }, (_, i) => [i, i + 1] as [number, number]),
  );

describe("ClusterState", () => {
  it("builds a linear cluster state", () => {
    const s = line(3);
    expect(s.stabilizers).toEqual(["+XZI", "+ZXZ", "+IZX"]);
    expect(s.vertexOperators).toEqual(["IA", "IA", "IA"]);
    expect(s.adjacencyList).toEqual([[1], [0, 2], [1]]);
  });

  it("gives the known stabilizers and VOPs for a small script", () => {
    const s = ClusterState.fromString("ADD_NODE 0 1 2\nCZ 0 1 1 2\nS 1\nH 2");
    expect(s.stabilizers).toEqual(["+XZI", "+ZYX", "+IZZ"]);
    expect(s.vertexOperators).toEqual(["IA", "YB", "YC"]);
  });

  it("applies √X, √Y and their inverses as exp(∓iπ/4 P)", () => {
    // VOPs from the Gates column of the vertex operator table (src/core/clifford.ts).
    const s = ClusterState.fromString("ADD_NODE 0 1 2 3\nSQRT_X 0\nSQRT_X_DAG 1\nSQRT_Y 2\nSQRT_Y_DAG 3");
    expect(s.vertexOperators).toEqual(["ZD", "YD", "XC", "ZC"]);
    // |+> is fixed by √X±, √Y sends X to -Z and √Y† sends it to +Z.
    expect(s.stabilizers).toEqual(["+XIII", "+IXII", "-IIZI", "+IIIZ"]);
    // Each gate twice is the Pauli, and each gate undoes its inverse.
    const t = ClusterState.fromString("ADD_NODE 0 1 2 3\nCZ 0 1 1 2 2 3\nSQRT_X 0 0 1\nSQRT_Y 2 2 3\nSQRT_X_DAG 1\nSQRT_Y_DAG 3");
    expect(t.vertexOperators).toEqual(["XA", "IA", "YA", "IA"]);
  });

  it("measures with a random outcome when none is forced (MZ without [0]/[1])", () => {
    const s = ClusterState.fromString("ADD_NODE 0 1\nCZ 0 1\nMZ 0");
    expect(s.numNodes).toBe(2);
    expect(s.adjacencyList).toEqual([[], []]);
  });

  it("forces measurement outcomes", () => {
    const s = line(2);
    expect(s.MZ(0, 1)).toBe(1);
    expect(s.MZ(0, 0)).toBe(1); // determined now, so the force is ignored
  });

  it("applies fusion gates to consecutive pairs", () => {
    const s = ClusterState.fromString("ADD_NODE 0 1 2 3\nFUSION_GATE[XZZX] 0 1 2 3");
    expect(s.numNodes).toBe(4);
    expect(() => ClusterState.fromString("ADD_NODE 0 1 2\nFUSION_GATE 0 1 2")).toThrow(/even/);
  });

  it("removes nodes and renumbers the rest", () => {
    const s = line(4);
    s.removeNode(1);
    expect(s.numNodes).toBe(3);
    expect(s.adjacencyList).toEqual([[], [2], [1]]);
  });

  it("duplicates a selection", () => {
    const s = line(3).duplicate([0, 1]);
    expect(s.numNodes).toBe(5);
    expect(s.adjacencyList).toEqual([[1], [0, 2], [1], [4], [3]]);
  });

  it("keeps vertex operators when removing nodes", () => {
    const s = line(3);
    s.S(2);
    s.removeNode(0);
    expect(s.vertexOperators).toEqual(["IA", "YB"]);
  });

  it("round-trips node-link JSON (same format as the Python app)", () => {
    const s = ClusterState.randomGraph(8, 0.4, true);
    const json = JSON.stringify(s.toJSON());
    const t = ClusterState.fromJSON(json);
    expect(t.equals(s)).toBe(true);
    expect(s.toJSON().links[0]).toMatchObject({ source: expect.any(Number), target: expect.any(Number) });
  });

  it("loads Cytoscape JSON", () => {
    const s = ClusterState.fromJSON({
      elements: {
        nodes: [{ data: { id: "a", vop: "IA" } }, { data: { id: "b", vop: "YC" } }],
        edges: [{ data: { source: "a", target: "b" } }],
      },
    });
    expect(s.adjacencyList).toEqual([[1], [0]]);
  });

  it("local complementation rewrite keeps the state", () => {
    const s = line(4);
    const before = canonicalStabilizers(s.stabilizers);
    s.localComplementationRewrite(1);
    expect(s.adjacencyList).not.toEqual(line(4).adjacencyList);
    expect(canonicalStabilizers(s.stabilizers)).toEqual(before);
  });

  it("throws JavaScript errors instead of aborting", () => {
    const s = line(2);
    expect(() => s.measure(5)).toThrow(/out of range/);
    expect(() => s.CZ(0, 0)).toThrow();
    expect(() => s.applyVOP(0, "QQ")).toThrow();
    expect(() => ClusterState.fromString("FOO 1")).toThrow(/Unknown operation/);
    // Still usable afterwards.
    expect(s.numNodes).toBe(2);
  });

  it("refuses huge inputs", () => {
    expect(() => ClusterState.fromString("H 999999")).toThrow(/At most/);
  });
});

describe("parser", () => {
  it("parses names, args, qubits and comments", () => {
    expect(parseOps("mx[1] 0 2 # c\nFUSION_GATE[XXZZ] 1 3")).toEqual([
      { name: "MX", qubits: [0, 2], arg: "1" },
      { name: "FUSION_GATE", qubits: [1, 3], arg: "XXZZ" },
    ]);
  });
});
