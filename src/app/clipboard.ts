// Copying and pasting qubits (Ctrl+C, Ctrl+V).

import type { Page } from "./page";

export interface Clipboard {
  readonly empty: boolean;
  /** Copy the selected qubits. */
  copy(): void;
  paste(): void;
}

export function setupClipboard({ session, view, show, run }: Page): Clipboard {
  let clipboard: number[] = [];
  const copyQubits = () => {
    clipboard = view.selectedQubits;
    show({ ok: true, message: clipboard.length ? `Copied ${clipboard.length} qubit(s); paste with Ctrl+V` : "Nothing selected to copy" });
  };
  const pasteQubits = () => {
    if (!clipboard.length) return show({ ok: false, message: "Clipboard is empty" });
    const n = session.state.numNodes;
    const valid = clipboard.filter((q) => q < n);
    // The copies are appended after the existing qubits; select them so they
    // can be moved or pasted from straight away.
    run(session.apply({ kind: "duplicate" }, valid), valid.map((_, i) => n + i));
  };

  return {
    get empty() {
      return !clipboard.length;
    },
    copy: copyQubits,
    paste: pasteQubits,
  };
}
