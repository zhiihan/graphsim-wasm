import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { graphsim, initGraphSim } from "../src/core/graphsim";
import { ClusterState } from "../src/core/clusterState";
import { canonicalStabilizers } from "../src/core/stabilizer";
import { Session } from "../src/app/session";
import type { Operation } from "../src/app/sessionData";
import { stabilizerGraph } from "../src/core/stabilizerGraph";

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

  it("replaying the move log repeats fusions, with their results and outcomes", () => {
    for (const mode of ["success", "failure", "random"] as const)
      for (const force of [-1, 0, 1, 2, 3] as const)
        for (const failure of [0, 1, 2] as const) {
          const s = lineSession(6);
          expect(s.apply({ kind: "fusion", type: "XYYZ", mode, force, failure }, [1, 3, 4, 2]).ok).toBe(true);
          const replay = ClusterState.fromString(s.log.join("\n"));
          expect(canonicalStabilizers(replay.stabilizers)).toEqual(canonicalStabilizers(s.state.stabilizers));
        }
  });

  it("says what a fusion measured", () => {
    const run = (mode: "success" | "failure" | "loss") => {
      const s = lineSession(4);
      const { message } = s.apply({ kind: "fusion", type: "XXZZ", mode, force: 1 }, [0, 3]);
      return [message, s.log.at(-1)];
    };
    expect(run("success")).toEqual(["XXZZ: fused 0 and 3: X0 X3 = 0, Z0 Z3 = 1", "FUSION_GATE[XXZZ-success-01] 0 3"]);
    expect(run("failure")).toEqual(["XXZZ: fusion of 0 and 3 failed: Z0 = 0, Z3 = 1", "FUSION_GATE[XXZZ-failure-ZZ-01] 0 3"]);
    expect(run("loss")).toEqual([
      expect.stringMatching(/^XXZZ: fusion of 0 and 3 lost, no outcomes, Z noise on neighbours \[1, 2\] \(/),
      expect.stringMatching(/^(# LOST 0 3|Z [12])$/),
    ]);
  });

  describe("a lost fusion", () => {
    const lose = (s: Session, qs: number[]) => s.apply({ kind: "fusion", type: "XXZZ", mode: "loss", force: 0 }, qs);
    /** Make each lost qubit's coin flip in turn: true puts a Z on its neighbours. */
    const coins = (...flips: boolean[]) => {
      const spy = vi.spyOn(Math, "random");
      for (const f of flips) spy.mockReturnValueOnce(f ? 0 : 0.9);
    };
    afterEach(() => vi.restoreAllMocks());

    it("marks the pair as lost and puts correlated Z noise on their neighbours", () => {
      for (const [f1, f2, vops] of [
        [false, false, ["IA", "IA", "IA", "IA"]],
        [true, false, ["ZA", "IA", "IA", "IA"]],
        [false, true, ["IA", "IA", "IA", "ZA"]],
      ] as const) {
        const s = lineSession(4);
        coins(f1, f2);
        expect(lose(s, [1, 2]).ok).toBe(true);
        expect(s.markOf).toEqual([f1 ? "flipped" : "noisy", "lost", "lost", f2 ? "flipped" : "noisy"]);
        expect(s.state.edges()).toEqual([]);
        expect(s.state.vertexOperators).toEqual(vops);
        expect(ClusterState.fromString(s.log.join("\n")).equals(s.state)).toBe(true);
      }
    });

    it("cancels two Zs on a shared neighbour", () => {
      const s = lineSession(3);
      coins(true, true);
      expect(lose(s, [0, 2]).message).toContain("Z noise on neighbours [1] (none flipped)");
      expect(s.state.vertexOperators[1]).toBe("IA");
    });

    it("leaves what a Z measurement of the lost qubits with those outcomes would, whatever the VOPs of the neighbours", () => {
      for (const gate of ["H", "S", "SQRT_X", "SQRT_Y"] as const)
        for (const f1 of [false, true])
          for (const f2 of [false, true]) {
            const s = lineSession(6);
            s.apply({ kind: "single", gate }, [1, 4]);
            const want = s.state.copy();
            want.measure(2, f1 ? 1 : 0, "Z");
            want.measure(3, f2 ? 1 : 0, "Z");
            coins(f1, f2);
            expect(lose(s, [2, 3]).ok).toBe(true);
            // The lost qubits' own states differ: measure them the same way.
            for (const [q, f] of [[2, f1], [3, f2]] as const) s.state.measure(q, f ? 1 : 0, "Z");
            expect(canonicalStabilizers(s.state.stabilizers)).toEqual(canonicalStabilizers(want.stabilizers));
          }
    });

    it("can have the noise on a neighbour switched on and off", () => {
      const s = lineSession(5);
      s.apply({ kind: "single", gate: "H" }, [0]);
      coins(false, false);
      lose(s, [1, 2]);
      const before = s.state.copy();
      expect(s.flipNoise(0)).toMatchObject({ ok: true, message: "Flipped qubit 0" });
      expect(s.log.at(-1)).toBe("X 0"); // Z before the H
      expect(s.markOf).toEqual(["flipped", "lost", "lost", "noisy", null]);
      expect(canonicalStabilizers(s.state.stabilizers)).not.toEqual(canonicalStabilizers(before.stabilizers));
      expect(ClusterState.fromString(s.log.join("\n")).equals(s.state)).toBe(true);
      expect(s.flipNoise(0).ok).toBe(true);
      expect(s.state.equals(before)).toBe(true);
      expect(s.markOf[0]).toBe("noisy");
      s.undo();
      expect(s.markOf[0]).toBe("flipped");
      for (const q of [1, 4, 9]) expect(s.flipNoise(q).ok).toBe(false);
    });

    it("keeps its marks through edits, undo and JSON, and can clear them", () => {
      const s = lineSession(7);
      coins(false, true);
      expect(lose(s, [2, 3]).ok).toBe(true);
      const marks = [null, "noisy", "lost", "lost", "flipped", null, null];
      expect(s.markOf).toEqual(marks);
      const t = new Session();
      expect(t.loadJSON(JSON.parse(JSON.stringify(s.toJSON()))).ok).toBe(true);
      expect(t.markOf).toEqual(marks);

      s.setLabel([0], "a"); // not a change to the state
      expect(s.markOf).toEqual(marks);
      expect(s.clearMarks([0, 1, 2]).ok).toBe(true);
      expect(s.markOf).toEqual([null, null, null, "lost", "flipped", null, null]);
      expect(s.clearMarks([0]).ok).toBe(false);
      for (let i = 0; i < 3; i++) s.undo();
      expect(s.markOf).toEqual(Array(7).fill(null));
    });

    it("drops the noise marks, but not the lost ones, at the next change to the state", () => {
      for (const [op, sel, after] of [
        [{ kind: "single", gate: "H" }, [0], [null, "lost", "lost", null, null]],
        [{ kind: "single", gate: "LCR" }, [3], [null, "lost", "lost", null, null]],
        [{ kind: "pair", gate: "CZ" }, [0, 3], [null, "lost", "lost", null, null]],
        [{ kind: "pivot" }, [3, 4], [null, "lost", "lost", null, null]],
        [{ kind: "removeNodes" }, [0, 1], ["lost", null, null]],
        [{ kind: "duplicate" }, [1], [null, "lost", "lost", null, null, "lost"]],
        [{ kind: "addNode" }, [], [null, "lost", "lost", null, null, null]],
      ] as [Operation, number[], unknown[]][]) {
        const s = lineSession(5);
        coins(false, true);
        lose(s, [1, 2]);
        const marks = ["noisy", "lost", "lost", "flipped", null];
        expect(s.markOf).toEqual(marks);
        expect(s.apply(op, sel).ok).toBe(true);
        expect(s.markOf).toEqual(after);
        expect(s.flipNoise(0).ok).toBe(false);
        s.undo();
        expect(s.markOf).toEqual(marks);
        // A failed operation changes nothing.
        expect(s.apply({ kind: "pair", gate: "CZ" }, [0]).ok).toBe(false);
        expect(s.markOf).toEqual(marks);
      }
    });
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

describe("Session groups", () => {
  it("groups, moves and ungroups qubits; empty groups go away", () => {
    const s = lineSession(4);
    const log = [...s.log];
    const r = s.group([0, 1]);
    expect(r.ok).toBe(true);
    expect(s.groups.map((g) => g.name)).toEqual(["Group 1"]);
    expect(s.qubitsInGroup(r.id!)).toEqual([0, 1]);
    const r2 = s.group([1, 2], "Pair");
    expect(s.groupOf).toEqual([r.id, r2.id, r2.id, null]);
    expect(s.addToGroup([3], r.id!).ok).toBe(true);
    expect(s.qubitsInGroup(r.id!)).toEqual([0, 3]);
    expect(s.ungroup([0, 3]).ok).toBe(true);
    expect(s.groups.map((g) => g.name)).toEqual(["Pair"]);
    expect(s.ungroup([0]).ok).toBe(false);
    expect(s.log).toEqual(log);
    s.undo();
    expect(s.groups.length).toBe(2);
    expect(s.deleteGroup(r2.id!).ok).toBe(true);
    expect(s.groupOf).toEqual([r.id, null, null, r.id]);
  });

  it("renames and recolours groups", () => {
    const s = lineSession(3);
    const a = s.group([0]).id!;
    s.group([1], "B");
    expect(s.updateGroup(a, { name: "B", color: "#00FF00" }).ok).toBe(true);
    expect(s.groupById(a)).toMatchObject({ name: "B 2", color: "#00ff00" });
    expect(s.updateGroup(a, { name: "  ", color: "green" }).ok).toBe(false);
  });

  it("follows qubits through add, remove and duplicate", () => {
    const s = lineSession(4);
    const g = s.group([1, 2], "Pair").id!;
    s.apply({ kind: "addNode" }, [1]);
    expect(s.groupOf[4]).toBeNull();
    s.apply({ kind: "duplicate" }, [2, 3]);
    expect(s.groups.map((x) => x.name)).toEqual(["Pair", "Pair copy"]);
    expect(s.groupOf.slice(5)).toEqual([s.groups[1].id, null]);
    s.apply({ kind: "removeNodes" }, [1, 2]);
    expect(s.groups.map((x) => x.name)).toEqual(["Pair copy"]);
    expect(s.qubitsInGroup(g)).toEqual([]);
    expect(s.groupOf.length).toBe(s.state.numNodes);
  });

  it("round-trips groups through JSON", () => {
    const s = lineSession(3);
    s.group([0, 2], "Ends");
    const json = JSON.stringify(s.toJSON());
    expect(JSON.parse(json).attrs.groups).toEqual(s.groups);
    const t = new Session();
    expect(t.loadText(json).ok).toBe(true);
    expect(t.groups).toEqual(s.groups);
    expect(t.groupOf).toEqual(s.groupOf);
    // No groups, no attrs.
    expect(lineSession(2).toJSON().attrs).toBeNull();
  });

  it("drops unknown group ids when loading", () => {
    const s = lineSession(2);
    s.group([0]);
    const data = s.toJSON() as any;
    data.nodes[1].data.group = "nope";
    data.attrs.groups.push({ id: "empty", name: "Empty" });
    const t = new Session();
    t.loadText(JSON.stringify(data));
    expect(t.groupOf).toEqual(["g1", null]);
    expect(t.groups.map((g) => g.id)).toEqual(["g1"]);
  });

  it("imports a JSON graph next to the current one as a group", () => {
    const s = lineSession(3);
    s.positions = [0, 1, 2].map((i) => ({ x: i * 100, y: 0 }));
    const other = lineSession(2);
    other.apply({ kind: "single", gate: "S" }, [0]);
    other.positions = [{ x: -50, y: 10 }, { x: 50, y: 10 }];
    other.setLabel([1], "out");
    other.assignStyle([0], "input");
    const r = s.importJSON(JSON.stringify(other.toJSON()), "wire.json");
    expect(r.ok).toBe(true);
    expect(s.state.numNodes).toBe(5);
    expect(s.state.vertexOperators.slice(3)).toEqual(other.state.vertexOperators);
    expect(s.state.edges()).toContainEqual([3, 4]);
    expect(s.positions.slice(3)).toEqual([{ x: 300, y: 0 }, { x: 400, y: 0 }]);
    expect(s.labelOf.slice(3)).toEqual([null, "out"]);
    expect(s.styleOf.slice(3)).toEqual(["input", null]);
    expect(s.styles.length).toBe(3);
    expect(s.groups.map((g) => g.name)).toEqual(["wire.json"]);
    expect(s.qubitsInGroup(s.groups[0].id)).toEqual([3, 4]);
    // The move log still rebuilds the state.
    const replay = ClusterState.fromString(s.log.join("\n"));
    expect(canonicalStabilizers(replay.stabilizers)).toEqual(canonicalStabilizers(s.state.stabilizers));
    s.undo();
    expect(s.state.numNodes).toBe(3);
    expect(s.groups).toEqual([]);
  });

  it("keeps the imported file's own groups, under new ids", () => {
    const s = lineSession(2);
    s.group([0, 1], "Left");
    const other = lineSession(3);
    other.group([0, 1], "Left");
    expect(s.importJSON(JSON.stringify(other.toJSON())).ok).toBe(true);
    expect(s.groups.map((g) => g.name)).toEqual(["Left", "Left 2"]);
    expect(s.groups[0].color).not.toBe(s.groups[1].color);
    expect(s.groupOf).toEqual(["g1", "g1", "g2", "g2", null]);
    expect(s.importJSON("ADD_NODE 0").ok).toBe(false);
    expect(s.importJSON(JSON.stringify(new Session().toJSON())).ok).toBe(false);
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

  it("exports a Python script that rebuilds the same graph and VOPs", () => {
    const s = lineSession(5);
    s.apply({ kind: "single", gate: "S" }, [1]);
    s.apply({ kind: "single", gate: "H" }, [3]);
    s.apply({ kind: "measure", basis: "Y", force: 1 }, [2]);
    s.apply({ kind: "addNode" }, [0]);
    const py = s.toPython();
    const n = s.state.numNodes;
    expect(py).toContain("import graphsim");
    expect(py).toContain(`gr = graphsim.GraphRegister(${n})`);

    // Follow the script's steps with the same simulator, compiled to WebAssembly.
    const lit = (name: string) => py.match(new RegExp(`^${name} = ([\\[{][\\s\\S]*?^[\\]}])`, "m"))![1];
    const edges = [...lit("edges").matchAll(/\((\d+), (\d+)\)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    const vops = [...lit("vops").matchAll(/(\d+): "(\w\w)"/g)].map((m) => [Number(m[1]), m[2]] as const);
    const gr = new (graphsim().GraphRegister)(n);
    for (let q = 0; q < n; q++) gr.H(q);
    for (const [u, v] of edges) gr.add_edge(u, v);
    for (const [q, vop] of vops) gr.VOP(q, vop);
    expect(gr.vop_list()).toEqual(s.state.vertexOperators);
    expect(gr.adjacency_list()).toEqual(s.state.adjacencyList);
    gr.delete();
  });
});

describe("Reduced and canonical forms", () => {
  // GHZ state as GraphSim stores it: reduced but not canonical.
  const ghz = () => {
    const s = new Session();
    s.loadText("ADD_NODE[YC] 0 1 2\nH 0\nCX 0 1 0 2");
    return s;
  };

  it("canonicalizes the whole graph without a selection, keeping the state", () => {
    const s = ghz();
    const before = canonicalStabilizers(s.state.stabilizers);
    expect(s.state.isReduced).toBe(true);
    expect(s.state.isCanonical).toBe(false);
    const r = s.apply({ kind: "transform", form: "canonical" }, []);
    expect(r.ok).toBe(true);
    expect(s.state.isCanonical).toBe(true);
    expect(s.state.vertexOperators).toEqual(["YC", "YC", "IA"]);
    expect(s.state.adjacencyList).toEqual([[2], [2], [0, 1]]);
    expect(canonicalStabilizers(s.state.stabilizers)).toEqual(before);
    expect(s.log.at(-1)).toBe("CANONICAL_FORM");
    s.undo();
    expect(s.state.isCanonical).toBe(false);
  });

  it("reduces, and the log replays", () => {
    const s = ghz();
    s.apply({ kind: "single", gate: "LCR" }, [1]);
    s.apply({ kind: "single", gate: "S" }, [2]);
    expect(s.state.isReduced).toBe(false);
    s.apply({ kind: "transform", form: "reduced" }, [0]);
    expect(s.state.isReduced).toBe(true);
    expect(s.log.at(-1)).toBe("REDUCED_FORM");
    const replay = ClusterState.fromString(s.log.join("\n"));
    expect(replay.equals(s.state)).toBe(true);
  });

  it("does nothing, and adds no undo step, when already in that form", () => {
    const s = ghz();
    s.apply({ kind: "transform", form: "canonical" }, []);
    const steps = s.log.length;
    const r = s.apply({ kind: "transform", form: "canonical" }, []);
    expect(r).toEqual({ ok: true, message: "Already in canonical form" });
    expect(s.log.length).toBe(steps);
  });

  it("states reached by different routes have the same canonical form", () => {
    const a = ClusterState.fromString("ADD_NODE 0 1 2 3\nCZ 0 1 1 2 2 3\nCANONICAL_FORM");
    const b = ClusterState.fromString("ADD_NODE 0 1 2 3\nCZ 0 1 1 2 2 3\nLCR 1 2 1\nCANONICAL_FORM");
    expect(a.equals(b)).toBe(true);
  });
});

it("script names for the forms are case-insensitive", () => {
  const a = ClusterState.fromString("ADD_NODE[YC] 0 1 2\nH 0\nCX 0 1 0 2\ncanonical_form");
  expect(a.isCanonical).toBe(true);
  const b = ClusterState.fromString("ADD_NODE 0 1\nCZ 0 1\nH 0 1\nreduced_form");
  expect(b.isReduced).toBe(true);
});

describe("edges in the drawn stabilizer graph", () => {
  const key = (es: [number, number][]) => es.map(([a, b]) => (a < b ? `${a}-${b}` : `${b}-${a}`)).sort();

  it("toggles only the drawn edge and keeps every loop, sign and colour", () => {
    for (let trial = 0; trial < 40; trial++) {
      const s = new Session();
      const n = 5;
      // Random local Cliffords on a random graph, drawn without rewrites or with them.
      s.loadText(`ADD_NODE ${[...Array(n).keys()].join(" ")}`);
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) if (Math.random() < 0.4) s.apply({ kind: "edges", action: "add" }, [i, j]);
      const gates = ["H", "S", "S_DAG", "X", "Y", "Z", "SQRT_X", "SQRT_Y"] as const;
      for (let k = 0; k < 8; k++) s.apply({ kind: "single", gate: gates[Math.floor(Math.random() * gates.length)] }, [Math.floor(Math.random() * n)]);

      const before = stabilizerGraph(s.state);
      const [a, b] = [0, 1 + Math.floor(Math.random() * (n - 1))];
      expect(s.apply({ kind: "edges", action: "toggle", drawn: true }, [a, b]).ok).toBe(true);
      const after = stabilizerGraph(s.state);

      // Even when the drawing needed local complementations (D or F VOPs).
      expect(after.nodes).toEqual(before.nodes);
      const want = new Set(key(before.edges));
      const e = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (want.has(e)) want.delete(e);
      else want.add(e);
      expect(key(after.edges)).toEqual([...want].sort());
      // From then on the stored graph is the drawn one.
      expect(after.rewrites).toEqual([]);
      expect(key(s.state.edges())).toEqual(key(after.edges));
      const replay = ClusterState.fromString(s.log.join("\n"));
      expect(canonicalStabilizers(replay.stabilizers)).toEqual(canonicalStabilizers(s.state.stabilizers));
    }
  });

  it("toggles every drawn edge among many selected qubits in one step", () => {
    for (let trial = 0; trial < 10; trial++) {
      const s = new Session();
      const n = 12;
      s.loadText(`ADD_NODE ${[...Array(n).keys()].join(" ")}`);
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) if (Math.random() < 0.3) s.apply({ kind: "edges", action: "add" }, [i, j]);
      const gates = ["H", "S", "S_DAG", "X", "Y", "Z", "SQRT_X", "SQRT_Y"] as const;
      for (let k = 0; k < 20; k++) s.apply({ kind: "single", gate: gates[Math.floor(Math.random() * gates.length)] }, [Math.floor(Math.random() * n)]);

      const before = stabilizerGraph(s.state);
      const sel = [...Array(n).keys()].filter(() => Math.random() < 0.6);
      expect(s.apply({ kind: "edges", action: "toggle", drawn: true }, sel).ok).toBe(true);
      const after = stabilizerGraph(s.state);
      expect(after.nodes).toEqual(before.nodes);
      const want = new Set(key(before.edges));
      for (let i = 0; i < sel.length; i++)
        for (let j = i + 1; j < sel.length; j++) {
          const e = `${Math.min(sel[i], sel[j])}-${Math.max(sel[i], sel[j])}`;
          if (want.has(e)) want.delete(e);
          else want.add(e);
        }
      expect(key(after.edges)).toEqual([...want].sort());
      const replay = ClusterState.fromString(s.log.join("\n"));
      expect(canonicalStabilizers(replay.stabilizers)).toEqual(canonicalStabilizers(s.state.stabilizers));
    }
  });

  it("adding a drawn edge next to a hidden √X leaves the neighbour's phase alone", () => {
    const s = new Session();
    s.loadText("ADD_NODE 0 1\nH 0\nS 0\nH 0\nZ 1");
    expect(stabilizerGraph(s.state).nodes[1]).toEqual({ hollow: false, loop: false, negative: true });
    s.apply({ kind: "edges", action: "add", drawn: true }, [0, 1]);
    const g = stabilizerGraph(s.state);
    expect(g.nodes).toEqual([
      { hollow: false, loop: false, negative: false },
      { hollow: false, loop: false, negative: true },
    ]);
    expect(key(g.edges)).toEqual(["0-1"]);
  });
});

describe("LC and pivot rewrites", () => {
  const key = (es: [number, number][]) => es.map(([a, b]) => (a < b ? `${a}-${b}` : `${b}-${a}`)).sort();
  const same = (s: Session, stabs: string[]) => expect(canonicalStabilizers(s.state.stabilizers)).toEqual(canonicalStabilizers(stabs));

  it("in the stabilizer graph, LC rewrite at a ±π/2 node redraws it and keeps the state", () => {
    const s = new Session();
    s.loadText("ADD_NODE 0 1 2\nCZ 0 1 0 2\nS 0");
    const before = s.state.stabilizers;
    expect(s.apply({ kind: "single", gate: "LCR", drawn: true }, [0]).ok).toBe(true);
    same(s, before);
    const g = stabilizerGraph(s.state);
    // Red with −π/2, neighbours −π/2, and the edge between the neighbours appears.
    expect(g.nodes).toEqual([
      { hollow: true, loop: true, negative: true },
      { hollow: false, loop: true, negative: true },
      { hollow: false, loop: true, negative: true },
    ]);
    expect(key(g.edges)).toEqual(["0-1", "0-2", "1-2"]);
    expect(g.rewrites).toEqual([]);
  });

  it("in the stabilizer graph, LC rewrite at a node without ±π/2 is refused", () => {
    const s = new Session();
    s.loadText("ADD_NODE 0 1 2\nCZ 0 1 1 2 0 2");
    const r = s.apply({ kind: "single", gate: "LCR", drawn: true }, [0]);
    expect(r.ok).toBe(false);
    expect(key(s.state.edges())).toEqual(["0-1", "0-2", "1-2"]);
  });

  it("pivot rewrite on a plain triangle edge turns both ends red and puts π on the third node", () => {
    const s = new Session();
    s.loadText("ADD_NODE 0 1 2\nCZ 0 1 1 2 0 2");
    const before = s.state.stabilizers;
    expect(s.apply({ kind: "pivot", drawn: true }, [0, 1]).ok).toBe(true);
    same(s, before);
    const g = stabilizerGraph(s.state);
    expect(g.nodes).toEqual([
      { hollow: true, loop: false, negative: false },
      { hollow: true, loop: false, negative: false },
      { hollow: false, loop: false, negative: true },
    ]);
    expect(key(g.edges)).toEqual(["0-1", "0-2", "1-2"]);
  });

  it("pivot rewrite needs an edge", () => {
    const s = lineSession(3);
    expect(s.apply({ kind: "pivot" }, [0, 2]).ok).toBe(false);
    expect(s.apply({ kind: "pivot" }, [0]).ok).toBe(false);
    expect(s.apply({ kind: "pivot" }, [], [[0, 1]]).ok).toBe(true);
  });

  it("pivot rewrites keep the state, store the drawing and replay from the log", () => {
    for (let trial = 0; trial < 60; trial++) {
      const s = new Session();
      const n = 6;
      s.loadText(`ADD_NODE ${[...Array(n).keys()].join(" ")}`);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.random() < 0.5) s.apply({ kind: "edges", action: "add" }, [i, j]);
      const gates = ["H", "S", "S_DAG", "X", "Z", "SQRT_X", "SQRT_Y"] as const;
      for (let k = 0; k < 8; k++) s.apply({ kind: "single", gate: gates[Math.floor(Math.random() * gates.length)] }, [Math.floor(Math.random() * n)]);
      for (const drawn of [true, false]) {
        const edges = drawn ? stabilizerGraph(s.state).edges : s.state.edges();
        if (!edges.length) continue;
        const [a, b] = edges[Math.floor(Math.random() * edges.length)];
        const before = s.state.stabilizers;
        expect(s.apply({ kind: "pivot", drawn }, [a, b]).ok).toBe(true);
        same(s, before);
        if (drawn) expect(key(s.state.edges())).toEqual(key(stabilizerGraph(s.state).edges));
      }
      const replay = ClusterState.fromString(s.log.join("\n"));
      expect(canonicalStabilizers(replay.stabilizers)).toEqual(canonicalStabilizers(s.state.stabilizers));
    }
  });
});
