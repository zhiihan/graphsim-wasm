// The toolbar: its buttons, and the operations they and the menus stand for.

import type { Basis, Force } from "../core/clusterState";
import { FUSION_TYPES, fusionParities, type FailureParity, type FusionForce, type FusionMode, type FusionType } from "../core/fusion";
import type { MenuItem } from "./contextMenu";
import type { Page } from "./page";
import { SINGLE_GATES, type Operation, type SingleGate } from "./sessionData";
import { $ } from "./util";

/** e.g. "Measures X₁X₂ and Z₁Z₂", for the first and second qubit of each pair. */
function fusionHint(type: FusionType): string {
  const [first, second] = fusionParities(type).map((p) => `${p[0]}₁${p[1]}₂`);
  return `Measures ${first} and ${second} on pairs, in selection order`;
}

/** Toolbar button → operation. Measurement and fusion settings are read at click time. */
export function operationFor(id: string): Operation | null {
  const force = Number($<HTMLSelectElement>("#measure-force").value) as Force;
  const fusionMode = $<HTMLSelectElement>("#fusion-mode").value as FusionMode;
  const fusionForce = Number($<HTMLSelectElement>("#fusion-force").value) as FusionForce;
  const failure = Number($<HTMLSelectElement>("#fusion-failure").value) as FailureParity;
  if (/^M[XYZ]$/.test(id)) return { kind: "measure", basis: id[1] as Basis, force };
  if (id.startsWith("F-")) return { kind: "fusion", type: id.slice(2) as FusionType, mode: fusionMode, force: fusionForce, failure };
  if ((SINGLE_GATES as readonly string[]).includes(id)) return { kind: "single", gate: id as SingleGate };
  if (id === "CX" || id === "CZ") return { kind: "pair", gate: id };
  if (id === "add-node") return { kind: "addNode" };
  if (id === "remove-node") return { kind: "removeNodes" };
  if (id === "duplicate") return { kind: "duplicate" };
  if (id === "pivot") return { kind: "pivot" };
  if (id === "add-edge") return { kind: "edges", action: "add" };
  if (id === "remove-edge") return { kind: "edges", action: "remove" };
  if (id === "toggle-edge") return { kind: "edges", action: "toggle" };
  return null;
}

/** The six fusions, with the result, outcomes and failure bases set in the toolbar. */
export const fusionItems = (apply: Page["apply"]): MenuItem[] =>
  FUSION_TYPES.map((type) => ({
    label: type,
    hint: fusionHint(type),
    run: () => apply(operationFor(`F-${type}`)!),
  }));

export function setupToolbar({ apply, undo, redo }: Page): void {
  document.querySelectorAll<HTMLButtonElement>("[data-op]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const op = operationFor(btn.dataset.op!);
      if (op) apply(op);
    });
  });

  $("#undo").addEventListener("click", undo);
  $("#redo").addEventListener("click", redo);
}
