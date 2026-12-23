// The menu bar: File, Edit, View, Rewrite, Apply and Help.

import { GRAPH_CODES, LOSS_DECODING } from "../features";
import type { Clipboard } from "./clipboard";
import { ContextMenu, type MenuItem } from "./contextMenu";
import { openDialog } from "./dialogs";
import type { Files } from "./files";
import type { GroupsTab } from "./groupsTab";
import type { LayoutName } from "./layouts";
import type { Page } from "./page";
import type { SidePanel } from "./sidePanel";
import type { SplitView } from "./splitView";
import { fusionItems, operationFor } from "./toolbar";
import { $ } from "./util";
import { GRAPHSIM_DOCS } from "./version";

const EXAMPLES: Record<string, string> = {
  "Line (5)": "ADD_NODE 0 1 2 3 4\nCZ 0 1 1 2 2 3 3 4",
  "Ring (6)": "ADD_NODE 0 1 2 3 4 5\nCZ 0 1 1 2 2 3 3 4 4 5 5 0",
  "Star graph (5)": "ADD_NODE 0 1 2 3 4\nCZ 0 1 0 2 0 3 0 4",
  "Square lattice 3×3": "ADD_NODE 0 1 2 3 4 5 6 7 8\nCZ 0 1 1 2 3 4 4 5 6 7 7 8\nCZ 0 3 3 6 1 4 4 7 2 5 5 8",
};

/** Layouts for View > Layout, in menu order. */
const LAYOUT_NAMES: [LayoutName, string][] = [
  ["force", "Force-directed"],
  ["circle", "Circle"],
  ["grid", "Grid"],
  ["tree", "Tree"],
  ["rings", "Rings by distance from the centre"],
];

export interface MenuBarDeps {
  /** The right-click menu, closed when one of these opens. */
  menu: ContextMenu;
  clipboard: Clipboard;
  files: Files;
  groups: GroupsTab;
  panel: SidePanel;
  splitView: SplitView;
  openStim: () => void;
  copyShareLink: () => Promise<void>;
}

export function setupMenuBar(
  { session, view, apply, undo, redo }: Page,
  { menu, clipboard, files, groups, panel, splitView, openStim, copyShareLink }: MenuBarDeps,
): void {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? "⌘" : "Ctrl+";
  /** Set a control in the side panel and let its own handler do the work. */
  const setControl = (sel: string, value: string | boolean) => {
    const el = $<HTMLInputElement | HTMLSelectElement>(sel);
    if (typeof value === "boolean") (el as HTMLInputElement).checked = value;
    else el.value = value;
    el.dispatchEvent(new Event("change"));
  };
  const optionsOf = (sel: string, current: string, apply: (v: string) => void): MenuItem[] =>
    [...$<HTMLSelectElement>(sel).options]
      .filter((o) => !o.hidden && !o.disabled)
      .map((o) => ({ label: o.text.replace(/ \(.*\)$/, ""), hint: o.text, checked: o.value === current, run: () => apply(o.value) }));

  const menus: Record<string, () => MenuItem[]> = {
    file: () => [
      { label: "New", hint: "Clear the graph (you can undo this)", run: files.resetGraph },
      { label: "Open…", run: () => $<HTMLInputElement>("#file-input").click() },
      {
        kind: "submenu",
        label: "Import",
        items: [
          { label: "Stim circuit…", hint: "Paste a Stim circuit and step through it gate by gate", run: () => openStim() },
          { label: "JSON…", hint: "Add the graph in a JSON file to this one, as a group", run: () => $<HTMLInputElement>("#import-input").click() },
        ],
      },
      { label: "Load script…", run: () => openDialog("load") },
      {
        kind: "submenu",
        label: "Examples",
        items: Object.entries(EXAMPLES).map(([name, script]) => ({ label: name, run: () => files.loadExample(script) })),
      },
      { kind: "separator" },
      {
        kind: "submenu",
        label: "Export as",
        items: [
          { label: "JSON (positions, styles, groups)…", run: files.exporters.json },
          { label: "Script (.txt)…", run: files.exporters.txt },
          { label: "SVG image…", run: files.exporters.svg },
          { label: "PNG image…", run: files.exporters.png },
          { label: "State table (.csv)…", run: files.exporters.csv },
          { label: "Python snippet (.py)…", hint: "A script that builds this state with the graphsim Python package", run: files.exporters.py },
          { kind: "separator" },
          { label: "PyZX graph (.zxg)…", hint: "The state as a ZX diagram for PyZX or ZXLive: pyzx.Graph.from_json(open(path).read())", run: files.exporters.pyzx },
          { label: "TikZ ZX diagram (.tex)…", hint: "The state as a ZX diagram in TikZ, for papers or TikZiT", run: files.exporters.tikz },
        ],
      },
      { label: "Copy share link", run: copyShareLink },
    ],
    edit: () => {
      const sel = view.selectedQubits.length > 0;
      return [
        { label: "Undo", shortcut: `${mod}Z`, disabled: !session.canUndo, run: undo },
        { label: "Redo", shortcut: mac ? "⌘⇧Z" : "Ctrl+Y", disabled: !session.canRedo, run: redo },
        { kind: "separator" },
        { label: "Copy qubits", shortcut: `${mod}C`, disabled: !sel, run: clipboard.copy },
        { label: "Paste qubits", shortcut: `${mod}V`, disabled: clipboard.empty, run: clipboard.paste },
        { label: "Duplicate qubits", hint: "Copy and paste the selection in one step", disabled: !sel, run: () => apply({ kind: "duplicate" }) },
        { label: "Delete qubits", shortcut: "Del", disabled: !sel, run: () => apply({ kind: "removeNodes" }) },
        { kind: "separator" },
        ...groups.menu(view.selectedQubits),
        { kind: "separator" },
        { label: "Select all", shortcut: `${mod}A`, run: () => view.selectAll() },
        { label: "Select none", shortcut: "Esc", run: () => view.clearSelection() },
      ];
    },
    view: () => {
      /** A side-panel tab: ticked while it shows; choosing it again closes the panel. A closed tab reopens. */
      const tab = (label: string, name: string): MenuItem => {
        const showing = panel.prefs.open && panel.prefs.tab === name;
        return { label, checked: showing, run: () => (showing ? panel.close() : panel.open(name)) };
      };
      return [
        { label: "Side panel", checked: panel.prefs.open, shortcut: `${mod}⇧P`, run: panel.toggle },
        tab("State table", "state"),
        tab("Notation", "view"),
        tab("Styles and labels", "styles"),
        tab("Groups", "groups"),
        tab("Circuit", "circuit"),
        ...(GRAPH_CODES ? [tab("Graph code", "code")] : []),
        ...(LOSS_DECODING ? [tab("Loss decoding", "loss")] : []),
        tab("LC equivalence", "lc"),
        { label: "Move log…", run: () => openDialog("log") },
        { kind: "separator" },
        {
          kind: "submenu",
          label: "Node labels",
          items: optionsOf("#label-mode", $<HTMLSelectElement>("#label-mode").value, (v) => setControl("#label-mode", v)),
        },
        {
          kind: "submenu",
          label: "Layout",
          items: LAYOUT_NAMES.map(([name, label]) => ({ label, disabled: session.busy, run: () => view.runLayout(name) })),
        },
        { label: "Snap to grid", checked: view.snapToGrid, run: () => (view.snapToGrid = !view.snapToGrid) },
        { label: "Fit to screen", run: () => view.fit() },
      ];
    },
    // Same state, another way of writing or drawing it.
    rewrite: () => {
      const qs = view.selectedQubits;
      const nq = qs.length;
      const empty = session.state.numNodes === 0;
      const stab = view.nodeStyle === "stabilizer";
      // In the stabilizer graph an LC rewrite only shows on a node with phase ±π/2.
      const lcrOk = nq > 0 && (!stab || qs.every((q) => session.drawnPhaseQuarter(q)));
      const edgeEnds: [number, number] | null =
        nq === 2 ? [qs[0], qs[1]] : nq === 0 && view.selectedEdges.length === 1 ? view.selectedEdges[0] : null;
      const pivotOk = !!edgeEnds && session.adjacent(edgeEnds[0], edgeEnds[1], stab);
      return [
        { kind: "header", label: "Rewrite the graph" },
        {
          label: "Reduced form",
          disabled: empty,
          hint: "Rewrite the graph so every VOP is IA, ZA, YB, XB, YC or XC and no edge joins two YC/XC qubits. Same state.",
          run: () => apply({ kind: "transform", form: "reduced" }),
        },
        {
          label: "Canonical form",
          disabled: empty,
          hint: "Rewrite the graph into the one standard form of its state (Hsieh, Lim and Wang, arXiv:2109.10210). Same state.",
          run: () => apply({ kind: "transform", form: "canonical" }),
        },
        {
          label: "LC rewrite",
          shortcut: "Q",
          hint: stab
            ? "Local complementation at a node with phase ±π/2: it turns red with the opposite phase, its neighbours gain −π/2 and the edges among them toggle. Same state."
            : "Local complementation with compensating Cliffords: same state, new graph",
          disabled: !lcrOk,
          run: () => apply({ kind: "single", gate: "LCR" }),
        },
        {
          label: "Pivot rewrite",
          shortcut: "P",
          hint: "Pivot on an edge (select it, or the two qubits at its ends): LC rewrites at its ends a, b, a. Same state, new graph.",
          disabled: !pivotOk,
          run: () => apply({ kind: "pivot" }),
        },
        { kind: "separator" },
        { kind: "header", label: "Draw the state" },
        ...optionsOf("#node-style", view.nodeStyle, (v) => setControl("#node-style", v)),
        {
          label: "ZX mode",
          hint: "Stabilizer mode only: draw it as a ZX diagram, with green Z spiders, red X spiders, phases for loops and signs, blue Hadamard edges between spiders of the same colour and plain wires between green and red",
          checked: view.zxColors,
          disabled: view.nodeStyle !== "stabilizer",
          run: () => setControl("#zx-colors", !view.zxColors),
        },
        {
          label: "Show phases",
          hint: view.zxColors
            ? "Always on in ZX mode"
            : "Stabilizer mode only: write a loop as π/2, a minus sign as π and both as 3π/2, instead of loops and signs",
          checked: view.phases,
          disabled: view.nodeStyle !== "stabilizer" || view.zxColors,
          run: () => setControl("#show-phases", !view.showPhases),
        },
        {
          label: "Split decomposition",
          hint: "In any mode: draw the graph as cliques, stars and prime graphs, one box each, joined by dashed lines between markers (squares). Same state, and only the drawing changes.",
          checked: view.splitView,
          disabled: empty && !view.splitView,
          run: () => void splitView.toggle(),
        },
      ];
    },
    // Changes the state.
    apply: () => {
      const nq = view.selectedQubits.length;
      const edgesOk = nq >= 2 || (nq === 0 && view.selectedEdges.length > 0);
      /** One toolbar operation, so the Measure and Fusion settings apply here too. */
      const op = (id: string, label: string, shortcut?: string, hint?: string, minQubits = 1): MenuItem => ({
        label,
        shortcut,
        hint,
        disabled: nq < minQubits,
        run: () => {
          const o = operationFor(id);
          if (o) apply(o);
        },
      });
      return [
        { kind: "header", label: "Clifford gates" },
        op("X", "Pauli X", "X"),
        op("Y", "Pauli Y", "Y"),
        op("Z", "Pauli Z", "Z"),
        op("H", "Hadamard", "H"),
        op("S", "S", "S"),
        op("S_DAG", "S†", "A"),
        {
          kind: "submenu",
          label: "Square roots",
          disabled: !nq,
          items: [
            op("SQRT_X", "√X", "D", "exp(−iπ/4 X) = HSH"),
            op("SQRT_X_DAG", "√X†", "F", "exp(+iπ/4 X)"),
            op("SQRT_Y", "√Y", "U", "exp(−iπ/4 Y) = HZ"),
            op("SQRT_Y_DAG", "√Y†", undefined, "exp(+iπ/4 Y)"),
          ],
        },
        op("CX", "CX", "C+X", "On pairs (control, target) in selection order; hold C, press X", 2),
        op("CZ", "CZ", "C+Z", "On pairs in selection order; hold C, press Z", 2),
        { kind: "separator" },
        { kind: "header", label: "Measure (outcome from the toolbar)" },
        op("MZ", "Measure Z"),
        op("MY", "Measure Y"),
        op("MX", "Measure X"),
        { kind: "separator" },
        { kind: "submenu", label: "Fusion (result from the toolbar)", disabled: nq < 2, items: fusionItems(apply) },
        { kind: "separator" },
        { kind: "header", label: "Graph" },
        { label: "Local complementation", shortcut: "W", disabled: !nq, run: () => apply({ kind: "single", gate: "LC" }) },
        { label: "Add qubit", shortcut: "N", hint: "Connected to the selected qubits", run: () => apply({ kind: "addNode" }) },
        { label: "Add edges", disabled: !edgesOk || nq === 0, run: () => apply({ kind: "edges", action: "add" }) },
        { label: "Toggle edges", shortcut: "E", disabled: !edgesOk, run: () => apply({ kind: "edges", action: "toggle" }) },
        { label: "Delete edges", shortcut: "⇧E", disabled: !edgesOk, run: () => apply({ kind: "edges", action: "remove" }) },
      ];
    },
    help: () => [
      { label: "Help and shortcuts", run: () => openDialog("help") },
      {
        label: "Vertex operator table",
        run: () => {
          const d = openDialog("help");
          const details = d.querySelector<HTMLDetailsElement>("details.clifford")!;
          details.open = true;
          details.scrollIntoView({ block: "start" });
        },
      },
      { label: "Version", run: () => openDialog("version") },
      { kind: "separator" },
      { label: "GraphSim documentation", run: () => window.open(GRAPHSIM_DOCS, "_blank", "noopener") },
      { label: "Source code on GitHub", run: () => window.open("https://github.com/zhiihan/graphsim-wasm", "_blank", "noopener") },
    ],
  };

  const menuBar = new ContextMenu();
  const menuButtons = [...document.querySelectorAll<HTMLButtonElement>(".menus [data-menu]")];
  let openName: string | null = null;
  menuBar.ignore = $(".menus");
  menuBar.onClosed = () => {
    openName = null;
    menuButtons.forEach((b) => b.setAttribute("aria-expanded", "false"));
  };
  const openMenuBar = (btn: HTMLButtonElement) => {
    const r = btn.getBoundingClientRect();
    menu.close();
    menuBar.open(menus[btn.dataset.menu!](), r.left, r.bottom + 1);
    openName = btn.dataset.menu!;
    btn.setAttribute("aria-expanded", "true");
  };
  menuBar.onArrowOut = (dir) => {
    const i = menuButtons.findIndex((b) => b.dataset.menu === openName);
    openMenuBar(menuButtons[(i + dir + menuButtons.length) % menuButtons.length]);
  };
  for (const btn of menuButtons) {
    btn.addEventListener("click", () => (openName === btn.dataset.menu ? menuBar.close() : openMenuBar(btn)));
    // As in desktop apps: once one menu is open, pointing at another opens it.
    btn.addEventListener("pointerenter", () => {
      if (openName && openName !== btn.dataset.menu) openMenuBar(btn);
    });
    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        openMenuBar(btn);
      }
    });
  }
}
