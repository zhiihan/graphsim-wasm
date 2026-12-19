import { beforeAll, describe, expect, it } from "vitest";
import { initGraphSim } from "../src/core/graphsim";
import { RemoteSession, type Transport } from "../src/app/remoteSession";
import { Session } from "../src/app/session";
import { SessionHost, type Request, type Response } from "../src/app/sessionHost";
import { stabilizerGraph } from "../src/core/stabilizerGraph";

beforeAll(async () => {
  await initGraphSim();
});

/**
 * A worker stand-in: a SessionHost on this thread, answering asynchronously
 * with copies (as postMessage would). With `held`, requests wait until
 * release() is called, like a worker busy with a long operation.
 */
function fakeWorker(held = false) {
  const queue: Request[] = [];
  let terminated = false;
  const workers: { host: SessionHost; t: Transport }[] = [];
  const connect = (): Transport => {
    const host = new SessionHost();
    terminated = false;
    const t: Transport = {
      post: (req) => {
        queue.push(structuredClone(req));
        if (!held) setTimeout(release);
      },
      onmessage: () => {},
      terminate: () => {
        terminated = true;
        queue.length = 0;
      },
    };
    workers.push({ host, t });
    return t;
  };
  const release = () => {
    const { host, t } = workers.at(-1)!;
    while (queue.length && !terminated) {
      const res = host.handle(queue.shift()!);
      if (res) t.onmessage(structuredClone(res) as Response);
    }
  };
  return { connect, release, workers, setHeld: (h: boolean) => (held = h) };
}

const LINE = "ADD_NODE 0 1 2 3\nCZ 0 1 1 2 2 3";

describe("RemoteSession", () => {
  it("mirrors the worker's session after each operation", async () => {
    const fake = fakeWorker();
    const remote = await RemoteSession.start(fake.connect);
    const local = new Session();
    for (const s of [remote, local]) {
      await s.loadText(LINE);
      await s.apply({ kind: "single", gate: "H" }, [1]);
      await s.apply({ kind: "measure", basis: "Z", force: 0 }, [3]);
      await s.group([0, 1], "Pair");
    }
    expect(remote.state.vertexOperators).toEqual(local.state.vertexOperators);
    expect(remote.state.adjacencyList).toEqual(local.state.adjacencyList);
    expect(remote.state.edges()).toEqual(local.state.edges());
    expect(remote.state.stabilizers).toEqual(local.state.stabilizers);
    expect(remote.log).toEqual(local.log);
    expect(remote.toJSON()).toEqual(local.toJSON());
    expect(remote.toPython()).toBe(local.toPython());
    expect(await remote.toCSV()).toBe(local.toCSV());
    expect(remote.canUndo).toBe(true);

    expect((await remote.undo()).ok).toBe(true);
    expect(remote.groups).toEqual([]);
    expect(remote.canRedo).toBe(true);
  });

  it("sends the stabilizer graph only while it is drawn", async () => {
    const fake = fakeWorker();
    const remote = await RemoteSession.start(fake.connect);
    await remote.loadText(`${LINE}\nH 0\nS 0`);
    expect(remote.drawing).toBeUndefined();
    await remote.setDrawn(true);
    const host = new Session();
    host.loadText(`${LINE}\nH 0\nS 0`);
    expect(remote.drawing).toEqual(stabilizerGraph(host.state));
    // It follows the state.
    await remote.apply({ kind: "single", gate: "Z" }, [2]);
    host.apply({ kind: "single", gate: "Z" }, [2]);
    expect(remote.drawing).toEqual(stabilizerGraph(host.state));
    expect(remote.drawnPhaseQuarter(0)).toBe(stabilizerGraph(host.state).nodes[0].loop);
    expect(remote.adjacent(0, 1, true)).toBe(true);
    await remote.setDrawn(false);
    expect(remote.drawing).toBeUndefined();
    // The ZX exports still get it from the worker.
    expect(await remote.stabilizerGraph()).toEqual(stabilizerGraph(host.state));
  });

  it("sends moved positions to the worker in one batch", async () => {
    const fake = fakeWorker();
    const remote = await RemoteSession.start(fake.connect);
    await remote.loadText(LINE);
    for (let q = 0; q < 4; q++) remote.setPosition(q, { x: q * 10, y: 5 });
    expect(remote.positions[2]).toEqual({ x: 20, y: 5 });
    // The next operation's undo step and result include the moves.
    await remote.apply({ kind: "single", gate: "X" }, [0]);
    expect(remote.positions.map((p) => p.x)).toEqual([0, 10, 20, 30]);
  });

  it("refuses a second change while one is running, and reports busy", async () => {
    const fake = fakeWorker(true);
    const remote = new RemoteSession(fake.connect);
    const events: boolean[] = [];
    remote.onBusyChange = (b) => events.push(b);
    const first = remote.loadText(LINE);
    expect(remote.busy).toBe(true);
    const second = await remote.apply({ kind: "single", gate: "H" }, [0]);
    expect(second.ok).toBe(false);
    expect(second.message).toMatch(/Still working/);
    fake.release();
    expect((await first).ok).toBe(true);
    expect(remote.busy).toBe(false);
    expect(events).toEqual([true, false]);
    expect(remote.state.numNodes).toBe(4);
  });

  it("cancel replaces the worker and keeps the graph as last drawn", async () => {
    const fake = fakeWorker();
    const remote = await RemoteSession.start(fake.connect);
    await remote.loadText(LINE);
    await remote.apply({ kind: "single", gate: "S" }, [2]);
    await remote.group([0, 1]);
    const before = remote.toJSON();
    const log = [...remote.log];

    fake.setHeld(true);
    const slow = remote.apply({ kind: "transform", form: "canonical" }, []);
    expect(remote.busy).toBe(true);
    fake.setHeld(false);
    const r = await remote.cancel();
    expect(r.ok).toBe(true);
    expect((await slow).message).toBe("Cancelled");
    expect(fake.workers).toHaveLength(2);
    expect(remote.busy).toBe(false);
    expect(remote.toJSON()).toEqual(before);
    expect(remote.log).toEqual(log);
    expect(remote.canUndo).toBe(false);
    // The new worker carries on from there.
    expect((await remote.apply({ kind: "single", gate: "H" }, [3])).ok).toBe(true);
    expect(remote.state.vertexOperators[3]).not.toBe(before.nodes[3].data?.vop);
  });

  it("handles a graph with more than 10,000 edges", async () => {
    const fake = fakeWorker();
    const remote = await RemoteSession.start(fake.connect);
    const n = 1500;
    const ops = [`ADD_NODE ${[...Array(n).keys()].join(" ")}`];
    let m = 0;
    for (let u = 0; u < n; u++) for (let k = 1; k <= 7; k++, m++) ops.push(`CZ ${u} ${(u + k * 37) % n}`);
    expect((await remote.loadText(ops.join("\n"))).ok).toBe(true);
    expect(remote.state.edges().length).toBeGreaterThan(10_000);
    // Too many qubits for the State tab, so no stabilizers are sent.
    expect(remote.state.stabilizers).toBeNull();
    expect((await remote.apply({ kind: "single", gate: "LC" }, [0])).ok).toBe(true);
  });
});

describe("SessionHost", () => {
  const complete = (n: number) => {
    const edges = [];
    for (let u = 0; u < n; u++) for (let v = u + 1; v < n; v++) edges.push(`CZ ${u} ${v}`);
    return `ADD_NODE ${[...Array(n).keys()].join(" ")}\n${edges.join("\n")}`;
  };

  it("sends the stabilizer graph up to the edge limit", () => {
    const host = new SessionHost(190);
    host.handle({ id: 1, method: "setDrawn", args: [true] });
    const res = host.handle({ id: 2, method: "loadText", args: [complete(20)] })!;
    expect(res.state!.drawing!.edges).toHaveLength(190);
    expect(res.state!.drawingError).toBeUndefined();
    expect(res.state!.drawingTooLarge).toBe(false);
  });

  it("does not send a stabilizer graph too large to draw", () => {
    const host = new SessionHost(189);
    host.handle({ id: 1, method: "setDrawn", args: [true] });
    const res = host.handle({ id: 2, method: "loadText", args: [complete(20)] })!;
    expect(res.state!.drawing).toBeNull();
    expect(res.state!.drawingError).toBe("the stabilizer graph has 190 edges, too many to draw");
    expect(res.state!.drawingTooLarge).toBe(true);
    // The state itself is still sent, to draw with VOP colours.
    expect(res.state!.adjacency[0]).toHaveLength(19);
  });

  it("gives up on a stabilizer graph that grows too large while being rewritten", () => {
    // A random graph whose VOPs need rewriting (D and F); rewriting makes it much denser.
    const n = 300;
    let rnd = 1;
    const r = () => (rnd = (rnd * 48271) % 2147483647) / 2147483647;
    const lines = [`ADD_NODE ${[...Array(n).keys()].join(" ")}`];
    const seen = new Set<string>();
    while (seen.size < 1500) {
      const u = Math.floor(r() * n);
      const v = Math.floor(r() * n);
      if (u === v || seen.has(`${Math.min(u, v)},${Math.max(u, v)}`)) continue;
      seen.add(`${Math.min(u, v)},${Math.max(u, v)}`);
      lines.push(`CZ ${u} ${v}`);
    }
    for (let q = 0; q < n; q++) for (const g of ["H", "S", "H S", "S H", "H S H", "S H S"][Math.floor(r() * 6)].split(" ")) lines.push(`${g} ${q}`);
    const script = lines.join("\n");

    const host = new SessionHost(5000);
    host.handle({ id: 1, method: "setDrawn", args: [true] });
    const res = host.handle({ id: 2, method: "loadText", args: [script] })!;
    expect(res.state!.drawing).toBeNull();
    expect(res.state!.drawingError).toBe("the stabilizer graph has over 5,000 edges, too many to draw");
    expect(res.state!.drawingTooLarge).toBe(true);

    // Without a limit the same state does draw, with many more edges.
    const s = new Session();
    s.loadText(script);
    expect(stabilizerGraph(s.state).edges.length).toBeGreaterThan(5000);
  });
});
