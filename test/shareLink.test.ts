import { beforeAll, describe, expect, it } from "vitest";
import { initGraphSim } from "../src/core/graphsim";
import { Session } from "../src/app/session";
import { ClusterState } from "../src/core/clusterState";
import { SHARE_KEY, decodeShareData, encodeShareHash } from "../src/app/shareLink";

beforeAll(async () => {
  await initGraphSim();
});

const roundTrip = async (s: Session) => {
  const hash = await encodeShareHash(s);
  expect(hash.startsWith(`${SHARE_KEY}=`)).toBe(true);
  expect(hash).toMatch(/^[\w=-]+$/);
  const json = await decodeShareData(new URLSearchParams(hash).get(SHARE_KEY)!);
  const t = new Session();
  expect(t.loadJSON(json).ok).toBe(true);
  return { t, hash };
};

describe("share links", () => {
  it("keep the state, positions, styles, labels and groups, not the move log", async () => {
    const s = new Session();
    expect(s.loadText("ADD_NODE 0 1 2 3\nCZ 0 1 1 2 2 3\nS 1\nMX[1] 3").ok).toBe(true);
    s.setPosition(0, { x: 12.4, y: -30.6 });
    s.setPosition(2, { x: 200, y: 75 });
    expect(s.assignStyle([0], "input").ok).toBe(true);
    expect(s.setLabel([1], "anc").ok).toBe(true);
    expect(s.group([1, 2]).ok).toBe(true);
    expect(s.apply({ kind: "fusion", type: "XXZZ", mode: "loss", force: 0 }, [0, 3]).ok).toBe(true);
    expect(s.markOf).toContain("lost");

    const { t } = await roundTrip(s);
    expect(t.state.equals(s.state)).toBe(true);
    expect(t.positions[0]).toEqual({ x: 12, y: -31 });
    expect(t.positions[2]).toEqual({ x: 200, y: 75 });
    expect(t.styles).toEqual(s.styles);
    expect(t.styleOf).toEqual(s.styleOf);
    expect(t.labelOf).toEqual(s.labelOf);
    expect(t.markOf).toEqual(s.markOf);
    expect(t.groups).toEqual(s.groups);
    expect(t.groupOf).toEqual(s.groupOf);
    expect(t.log).toEqual([]);
  });

  it("are much shorter than the plain move log", async () => {
    const s = new Session();
    const n = 40;
    s.loadText(`ADD_NODE ${[...Array(n).keys()].join(" ")}\nCZ ${[...Array(n - 1).keys()].flatMap((i) => [i, i + 1]).join(" ")}`);
    for (let i = 0; i < n; i++) s.apply({ kind: "single", gate: "H" }, [i]);
    const plain = encodeURIComponent(s.log.join("\n")).length;
    const { hash } = await roundTrip(s);
    expect(hash.length).toBeLessThan(plain);
  });

  it("reject damaged data", async () => {
    await expect(decodeShareData("not-a-link")).rejects.toThrow();
  });
});

describe("share link size", () => {
  it("stays tiny for a laid-out grid graph", async () => {
    const n = 1000;
    const edges: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      if ((i + 1) % 32 && i + 1 < n) edges.push([i, i + 1]);
      if (i + 32 < n) edges.push([i, i + 32]);
    }
    const s = new Session();
    s.load(ClusterState.fromGraph(n, edges), { positions: [...Array(n).keys()].map((i) => ({ x: (i % 32) * 80, y: Math.floor(i / 32) * 80 })) });
    const { t, hash } = await roundTrip(s);
    expect(hash.length).toBeLessThan(300);
    expect(t.state.equals(s.state)).toBe(true);
    expect(t.positions).toEqual(s.positions);
  });
});
