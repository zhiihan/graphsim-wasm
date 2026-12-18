import { describe, expect, it } from "vitest";
import graphsim from "../src/wasm/graphsim-version.json";
import { versionRows, versionText } from "../src/app/version";

describe("Help > Version", () => {
  it("lists this build and the GraphSim it runs", () => {
    const rows = versionRows("TestBrowser/1.0");
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r]));
    expect(byLabel["GraphSim-Web"].value).toMatch(/^\d+\.\d+\.\d+$/);
    expect(byLabel["Built"].value).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d UTC$/);
    expect(byLabel[`GraphSim (${graphsim.package})`].value).toBe(graphsim.version);
    expect(byLabel["GraphSim commit"].href).toBe(`https://github.com/zhiihan/GraphSim/commit/${graphsim.commit}`);
    expect(byLabel["GraphSim docs"].href).toBe("https://graphsim.readthedocs.io/en/latest/");
    expect(byLabel["Browser"].value).toBe("TestBrowser/1.0");
  });

  it("copies full commit hashes", () => {
    const text = versionText();
    expect(text).toContain(`GraphSim commit: ${graphsim.commit}`);
    expect(text).not.toContain("Browser:");
  });

  it("records a GraphSim version", () => {
    expect(graphsim.package).toBe("graphstatesim");
    expect(graphsim.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(graphsim.commit).toMatch(/^[0-9a-f]{40}$/);
  });
});
