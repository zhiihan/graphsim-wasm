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
