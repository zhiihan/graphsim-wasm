import { afterEach, describe, expect, it, vi } from "vitest";
import { loadJSONSetting, loadSetting, saveSetting } from "../src/app/settings";

const fakeStorage = (items: Record<string, string> = {}) => {
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => items[k] ?? null,
    setItem: (k: string, v: string) => void (items[k] = v),
    removeItem: (k: string) => void delete items[k],
  });
  return items;
};

afterEach(() => vi.unstubAllGlobals());

describe("settings", () => {
  it("reads what earlier versions of the page saved, and writes the same keys", () => {
    const items = fakeStorage({ "graphsim-wasm.zxColors": "0", "graphsim-wasm.panel": '{"width":400}' });
    expect(loadSetting("zxColors")).toBe("0");
    expect(loadJSONSetting("panel")).toEqual({ width: 400 });
    saveSetting("nodeStyle", "vop");
    saveSetting("zxColors", null);
    expect(items).toEqual({ "graphsim-wasm.nodeStyle": "vop", "graphsim-wasm.panel": '{"width":400}' });
  });

  it("gives null for a setting that is missing or isn't JSON", () => {
    fakeStorage({ "graphsim-wasm.theme": "{oops" });
    expect(loadSetting("panel")).toBeNull();
    expect(loadJSONSetting("panel")).toBeNull();
    expect(loadJSONSetting("theme")).toBeNull();
  });

  it("carries on when storage refuses", () => {
    const refuse = () => {
      throw new Error("denied");
    };
    vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
    expect(loadSetting("theme")).toBeNull();
    expect(() => saveSetting("theme", "x")).not.toThrow();
    expect(() => saveSetting("theme", null)).not.toThrow();
  });
});
