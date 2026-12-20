import { describe, expect, it } from "vitest";
import { equivalents, multiply, timesI, weight } from "../src/core/pauli";

describe("Pauli strings", () => {
  it("multiplies with phases", () => {
    expect(multiply("+X", "+Y")).toBe("+iZ");
    expect(multiply("+Y", "+X")).toBe("-iZ");
    expect(multiply("+XZ", "+ZX")).toBe("+YY");
    expect(multiply("-XI", "+XX")).toBe("-IX");
    // Y = iXZ.
    expect(timesI(multiply("+X", "+Z"), 1)).toBe("+Y");
    expect(weight("-iXIZY")).toBe(3);
  });

  it("lists the operators equivalent up to a group, lightest first", () => {
    const gens = ["+ZZI", "+IZZ"];
    const eq = equivalents("+XXX", gens);
    expect(eq.count).toBe(4);
    expect(eq.at(0)).toBe("+XXX");
    const all = [0, 1, 2, 3].map(eq.at);
    expect(new Set(all).size).toBe(4);
    expect(eq.at(4)).toBe("+XXX"); // wraps around
    expect(equivalents("+Z", []).count).toBe(1);
  });
});
