import { beforeAll, describe, expect, it } from "vitest";
import { initGraphSim } from "../src/core/graphsim";
import { Session } from "../src/app/session";
import { MAX_LOG_LINK, SHARE_KEY, decodeShareData, encodeShareHash } from "../src/app/shareLink";

beforeAll(async () => {
  await initGraphSim();
});

const roundTrip = async (s: Session) => {
  const hash = await encodeShareHash(s);
  expect(hash.startsWith(`${SHARE_KEY}=`)).toBe(true);
  expect(hash).toMatch(/^[\w=-]+$/);
  const { json, log } = await decodeShareData(new URLSearchParams(hash).get(SHARE_KEY)!);
  const t = new Session();
  expect(t.loadJSON(json, log).ok).toBe(true);
  return { t, hash };
};

describe("share links", () => {
  it("keep the state, positions, styles, labels, groups and move log", async () => {
    const s = new Session();
    expect(s.loadText("ADD_NODE 0 1 2 3\nCZ 0 1 1 2 2 3\nS 1\nMX[1] 3").ok).toBe(true);
    s.setPosition(0, { x: 12.4, y: -30.6 });
    s.setPosition(2, { x: 200, y: 75 });
    expect(s.assignStyle([0], "input").ok).toBe(true);
    expect(s.setLabel([1], "anc").ok).toBe(true);
    expect(s.group([1, 2]).ok).toBe(true);

    const { t } = await roundTrip(s);
    expect(t.state.equals(s.state)).toBe(true);
    expect(t.positions[0]).toEqual({ x: 12, y: -31 });
    expect(t.positions[2]).toEqual({ x: 200, y: 75 });
    expect(t.styles).toEqual(s.styles);
    expect(t.styleOf).toEqual(s.styleOf);
    expect(t.labelOf).toEqual(s.labelOf);
    expect(t.groups).toEqual(s.groups);
    expect(t.groupOf).toEqual(s.groupOf);
    expect(t.log).toEqual(s.log);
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

  it("drop the move log when it would make the link too long", async () => {
    const s = new Session();
    s.loadText(`ADD_NODE ${[...Array(100).keys()].join(" ")}`);
    // A varied log, so it doesn't compress away: pseudo-random edge toggles.
    let seed = 1;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % 100);
    for (let i = 0; i < 5000; i++) {
      const u = rand();
      const v = (u + 1 + (rand() % 99)) % 100;
      s.apply({ kind: "edges", action: "toggle" }, [u, v]);
    }
    const { t, hash } = await roundTrip(s);
    expect(hash.length).toBeLessThanOrEqual(MAX_LOG_LINK);
    expect(t.log).toEqual([]);
    expect(t.state.equals(s.state)).toBe(true);
  });

  it("reject damaged data", async () => {
    await expect(decodeShareData("not-a-link")).rejects.toThrow();
  });
});
