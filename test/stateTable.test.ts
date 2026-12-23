import { beforeAll, describe, expect, it } from "vitest";
import { initGraphSim } from "../src/core/graphsim";
import { ClusterState } from "../src/core/clusterState";
import { CLIFFORDS } from "../src/core/clifford";
import { canonicalStabilizers } from "../src/core/stabilizer";
import { graphStabilizers, stabilizerGraph, type StabilizerGraph } from "../src/core/stabilizerGraph";
import { Session } from "../src/app/session";
import { csvTable, stateTable } from "../src/app/stateTable";

beforeAll(async () => {
  await initGraphSim();
});

/** A line 0-1-2: a minus sign, a hollow node and a loop. */
const LINE: StabilizerGraph = {
  nodes: [
    { hollow: false, loop: false, negative: true },
    { hollow: true, loop: false, negative: false },
    { hollow: false, loop: true, negative: true },
  ],
  edges: [
    [0, 1],
    [1, 2],
  ],
  rewrites: [],
};
const STATE = { vops: ["ZA", "YC", "XB"], adjacency: [[1], [0, 2], [1]], stabilizers: ["-XXI", "+ZZZ", "-IXY"] };

describe("stateTable", () => {
  it("lists the vertex operators in VOP mode", () => {
    const t = stateTable("vop", STATE, LINE);
    expect(t.headers).toEqual(["Qubit", "VOP", "Neighbors", "Stabilizer"]);
    expect(t.rows[1]).toEqual(["1", "YC", "0, 2", "+ZZZ"]);
  });

  it("describes nodes, phases or spiders in the other modes", () => {
    const stab = stateTable("stabilizer", STATE, LINE);
    expect(stab.headers).toEqual(["Qubit", "Node", "Neighbors", "Stabilizer"]);
    expect(stab.rows).toEqual([
      ["0", "solid, minus", "1", "-XXI"],
      ["1", "hollow", "0, 2", "+ZZZ"],
      ["2", "solid, minus, loop", "1", "-IXY"],
    ]);
    expect(stateTable("phases", STATE, LINE).rows.map((r) => r.slice(1, 3))).toEqual([["solid", "π"], ["hollow", "0"], ["solid", "3π/2"]]);
    const zx = stateTable("zx", STATE, LINE);
    expect(zx.headers).toEqual(["Qubit", "Spider", "Phase", "Neighbors", "Stabilizer"]);
    expect(zx.rows.map((r) => r.slice(1, 3))).toEqual([["green Z", "π"], ["red X", "0"], ["green Z", "3π/2"]]);
  });

  it("falls back to VOPs without a drawing, limits rows and leaves out missing stabilizers", () => {
    expect(stateTable("zx", STATE, null).format).toBe("vop");
    const t = stateTable("zx", { ...STATE, stabilizers: null }, LINE, 2);
    expect(t.rows).toEqual([
      ["0", "green Z", "π", "1", ""],
      ["1", "red X", "0", "0, 2", ""],
    ]);
  });

  it("writes plain ASCII CSV", () => {
    expect(csvTable(stateTable("zx", STATE, LINE)).split("\r\n")).toEqual([
      "Qubit,Spider,Phase,Neighbors,Stabilizer",
      "0,green Z,pi,1,-XXI",
      "1,red X,0,0 2,+ZZZ",
      "2,green Z,3pi/2,1,-IXY",
      "",
    ]);
    expect(csvTable(stateTable("stabilizer", STATE, LINE)).split("\r\n")[1]).toBe('0,"solid, minus",1,-XXI');
  });

  it("gives the session's CSV in the asked format", () => {
    const s = new Session();
    s.loadText("ADD_NODE 0 1\nCZ 0 1\nH 1");
    expect(s.toCSV("zx", stabilizerGraph(s.state)).split("\r\n").slice(0, 3)).toEqual([
      "Qubit,Spider,Phase,Neighbors,Stabilizer",
      "0,green Z,0,1,+XX",
      "1,red X,0,0,+ZZ",
    ]);
  });
});

describe("graphStabilizers", () => {
  it("generates the state's stabilizer group for every pair of VOPs, with GraphSim's own generators if nothing was rewritten", () => {
    let kept = 0;
    let rewritten = 0;
    for (const a of CLIFFORDS)
      for (const b of CLIFFORDS) {
        // A triangle with a tail, so local complementations change edges.
        const s = ClusterState.fromGraph(4, [[0, 1], [1, 2], [0, 2], [2, 3]], [a.name, b.name, "IA", "XB"]);
        const g = stabilizerGraph(s);
        const own = graphStabilizers(g);
        expect(canonicalStabilizers(own)).toEqual(canonicalStabilizers(s.stabilizers));
        if (g.rewrites.length) rewritten++;
        else {
          kept++;
          expect(own).toEqual(s.stabilizers);
        }
        s.dispose();
      }
    // 16 of the 24 VOPs can be drawn directly.
    expect(kept).toBe(256);
    expect(rewritten).toBe(320);
  });
});
