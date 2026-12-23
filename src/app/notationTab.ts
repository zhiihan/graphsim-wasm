// The Notation tab: how the graph is drawn (VOPs, stabilizer graph, ZX mode,
// phases) and what its labels say. Its colours are in colours.ts.

import type { LabelMode, NodeStyle } from "./graphView";
import type { Page } from "./page";
import { $ } from "./util";

export interface NotationTab {
  /** Draw VOPs instead of a stabilizer graph that can't be drawn, saying why. */
  switchToVopMode(reason: string): void;
  /** Apply the choices kept from the last visit, and draw the graph. */
  restore(): Promise<void>;
}

export function setupNotationTab({ session, view, show, refresh }: Page): NotationTab {
  $<HTMLSelectElement>("#label-mode").addEventListener("change", (e) => {
    view.labelMode = (e.target as HTMLSelectElement).value as LabelMode;
    view.relabel();
  });
  const NODE_STYLE_KEY = "graphsim-wasm.nodeStyle";
  const nodeStyle = $<HTMLSelectElement>("#node-style");
  /**
   * Resolves once the worker sends the drawing for this style. `remember`:
   * keep the choice for the next visit (not for an automatic switch).
   */
  const setNodeStyle = (style: NodeStyle, remember = true): Promise<void> => {
    view.nodeStyle = style;
    nodeStyle.value = style;
    $("#node-style-hint").hidden = style !== "stabilizer";
    $("#vop-style-hint").hidden = style !== "vop";
    // The stabilizer graph draws no VOP colours, and its labels are only the
    // signs, with or without the index: hide what it doesn't use.
    const stab = style === "stabilizer";
    $("#vop-colors").hidden = stab;
    $("#zx-colors-row").hidden = !stab;
    const labelSelect = $<HTMLSelectElement>("#label-mode");
    const names: Record<string, Record<NodeStyle, string>> = {
      vop: { vop: "Label, else vertex operator", stabilizer: "Label and sign" },
      index: { vop: "Qubit index", stabilizer: "Index, label and sign" },
      both: { vop: "Label, index and VOP", stabilizer: "" },
    };
    for (const o of labelSelect.options) {
      const text = names[o.value]?.[style];
      if (text) o.text = text;
      o.hidden = o.disabled = stab && !text;
    }
    const fallback: Record<string, LabelMode> = { both: "index", none: "vop" };
    if (stab && fallback[labelSelect.value]) {
      labelSelect.value = fallback[labelSelect.value];
      view.labelMode = labelSelect.value as LabelMode;
    }
    if (remember) {
      try {
        localStorage.setItem(NODE_STYLE_KEY, style);
      } catch {
        // Storage unavailable: the choice lasts for this page only.
      }
    }
    return session.setDrawn(stab);
  };

  const switchToVopMode = (reason: string) => {
    const before = $("#status").textContent ?? "";
    void setNodeStyle("vop", false).then(() => {
      refresh();
      show({ ok: true, message: `${before ? `${before}. ` : ""}Switched to VOP mode: ${reason}` });
    });
  };

  nodeStyle.addEventListener("change", async () => {
    await setNodeStyle(nodeStyle.value as NodeStyle);
    refresh();
    // The edge colour depends on the drawing when ZX colours are on.
    if (view.zxColors) view.setTheme(view.colors);
  });

  // ZX mode for the stabilizer graph: on by default, and turning
  // them off is remembered like the drawing.
  const ZX_KEY = "graphsim-wasm.zxColors";
  const zxBox = $<HTMLInputElement>("#zx-colors");
  /** ZX mode always shows phases, so the box is ticked and locked there. */
  const syncPhasesBox = () => {
    const box = $<HTMLInputElement>("#show-phases");
    box.checked = view.phases;
    box.disabled = view.zxColors;
  };
  const setZxColors = (on: boolean) => {
    view.zxColors = zxBox.checked = on;
    syncPhasesBox();
    // Loops and signs are drawn differently, so redraw, then restyle the edges.
    refresh();
    view.setTheme(view.colors);
    try {
      if (on) localStorage.removeItem(ZX_KEY);
      else localStorage.setItem(ZX_KEY, "0");
    } catch {
      // Storage unavailable: the choice lasts for this page only.
    }
  };
  zxBox.addEventListener("change", () => setZxColors(zxBox.checked));

  // Phases instead of loops and signs outside ZX mode: off by default, remembered when on.
  const PHASES_KEY = "graphsim-wasm.showPhases";
  const phasesBox = $<HTMLInputElement>("#show-phases");
  const setShowPhases = (on: boolean) => {
    view.showPhases = on;
    syncPhasesBox();
    refresh();
    try {
      if (on) localStorage.setItem(PHASES_KEY, "1");
      else localStorage.removeItem(PHASES_KEY);
    } catch {
      // Storage unavailable: the choice lasts for this page only.
    }
  };
  phasesBox.addEventListener("change", () => setShowPhases(phasesBox.checked));

  const restore = async () => {
    // The stabilizer graph is the default; a stored choice of VOP colours wins.
    let storedStyle: string | null = null;
    try {
      storedStyle = localStorage.getItem(NODE_STYLE_KEY);
    } catch {
      // Ignore unreadable storage.
    }
    await setNodeStyle(storedStyle === "vop" ? "vop" : "stabilizer");
    let zxStored: string | null = null;
    try {
      zxStored = localStorage.getItem(ZX_KEY);
    } catch {
      // Ignore unreadable storage.
    }
    setZxColors(zxStored !== "0");
    try {
      if (localStorage.getItem(PHASES_KEY) === "1") setShowPhases(true);
    } catch {
      // Ignore unreadable storage.
    }
  };

  return { switchToVopMode, restore };
}
