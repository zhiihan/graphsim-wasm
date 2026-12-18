import { describe, expect, it } from "vitest";
import { GROUP_COLORS, cleanGroupName, newGroupId, newGroupName, nextGroupColor, parseGroups } from "../src/app/qubitGroups";

describe("qubit groups", () => {
  it("picks unused ids, names and the least used colour", () => {
    const gs = [
      { id: "g1", name: "Group 1", color: GROUP_COLORS[0] },
      { id: "g3", name: "Group 2", color: GROUP_COLORS[1] },
    ];
    expect(newGroupId(gs)).toBe("g4");
    expect(newGroupName(gs)).toBe("Group 3");
    expect(newGroupName(gs, "Group 1")).toBe("Group 3");
    expect(newGroupName(gs, "Wire")).toBe("Wire");
    expect(newGroupName([...gs, { id: "w", name: "Wire", color: "#000000" }], "Wire")).toBe("Wire 2");
    expect(newGroupName(gs, "  Input  ")).toBe("Input");
    expect(nextGroupColor(gs)).toBe(GROUP_COLORS[2]);
  });

  it("cleans names", () => {
    expect(cleanGroupName("  a very long group name that goes on  ")).toBe("a very long group name t");
  });

  it("reads groups from untrusted JSON", () => {
    expect(parseGroups("nope")).toBeNull();
    const gs = parseGroups([
      { id: "a", name: "A", color: "#ABCDEF" },
      { id: "a", name: "again" },
      { id: "b", name: "  " },
      { id: 3, name: "C" },
      { id: "d", name: "D", color: "red" },
      null,
    ])!;
    expect(gs.map((g) => g.id)).toEqual(["a", "d"]);
    expect(gs[0].color).toBe("#abcdef");
    expect(GROUP_COLORS).toContain(gs[1].color);
  });
});
