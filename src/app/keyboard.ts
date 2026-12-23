// Keyboard shortcuts.

import type { Clipboard } from "./clipboard";
import type { GroupsTab } from "./groupsTab";
import type { Page } from "./page";
import type { SidePanel } from "./sidePanel";

export interface KeyboardDeps {
  clipboard: Clipboard;
  groups: GroupsTab;
  panel: SidePanel;
  /** Keys for the circuit stepper; true if handled. */
  stepperKey: (key: string) => boolean;
}

export function setupKeyboard({ view, apply, undo, redo }: Page, { clipboard, groups, panel, stepperKey }: KeyboardDeps): void {
  // Holding C turns X and Z into the two-qubit gates (C+X = CX, C+Z = CZ).
  let cHeld = false;
  document.addEventListener("keyup", (e) => {
    if (e.key.toLowerCase() === "c") cHeld = false;
  });
  window.addEventListener("blur", () => (cHeld = false));

  document.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select, [contenteditable]")) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const handled = () => e.preventDefault();

    if (mod && e.shiftKey && key === "p") return handled(), panel.toggle();
    if (mod && key === "z" && !e.shiftKey) return handled(), undo();
    if (mod && (key === "y" || (key === "z" && e.shiftKey))) return handled(), redo();
    if (mod && key === "c") return handled(), clipboard.copy();
    if (mod && key === "v") return handled(), clipboard.paste();
    if (mod && key === "a") return handled(), view.selectAll();
    if (mod && key === "g") return handled(), e.shiftKey ? groups.ungroup() : groups.group();
    if (mod || e.altKey) return;
    if (stepperKey(key)) return handled();

    if (key === "escape") return handled(), view.clearSelection();
    if (key === "backspace" || key === "delete") return handled(), apply({ kind: "removeNodes" });
    if (key === "n") return handled(), apply({ kind: "addNode" });
    if (key === "e") return handled(), apply({ kind: "edges", action: e.shiftKey ? "remove" : "toggle" });
    if (key === "h" && !e.shiftKey) return handled(), apply({ kind: "single", gate: "H" });
    if (key === "g") return handled(), e.shiftKey ? groups.ungroup() : groups.group();
    if (key === "w" && !e.shiftKey) return handled(), apply({ kind: "single", gate: "LC" });
    if (key === "q" && !e.shiftKey) return handled(), apply({ kind: "single", gate: "LCR" });
    if (key === "p" && !e.shiftKey) return handled(), apply({ kind: "pivot" });
    if (key === "c") return handled(), (cHeld = true);
    if (e.shiftKey || e.repeat) return;
    if (key === "x" || key === "z") {
      const gate = key.toUpperCase() as "X" | "Z";
      return handled(), apply(cHeld ? { kind: "pair", gate: `C${gate}` } : { kind: "single", gate });
    }
    if (key === "y") return handled(), apply({ kind: "single", gate: "Y" });
    if (key === "s") return handled(), apply({ kind: "single", gate: "S" });
    if (key === "a") return handled(), apply({ kind: "single", gate: "S_DAG" });
    if (key === "d") return handled(), apply({ kind: "single", gate: "SQRT_X" });
    if (key === "f") return handled(), apply({ kind: "single", gate: "SQRT_X_DAG" });
    if (key === "u") return handled(), apply({ kind: "single", gate: "SQRT_Y" });
  });
}
