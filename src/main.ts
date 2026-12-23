import "bootstrap/dist/css/bootstrap.min.css";
import "bootstrap-icons/font/bootstrap-icons.min.css";
import "./style.css";
import type { Basis, Force } from "./core/clusterState";
import { FUSION_TYPES, fusionParities, type FailureParity, type FusionForce, type FusionMode, type FusionType } from "./core/fusion";
import { SINGLE_GATES, type Operation, type Result, type SingleGate } from "./app/sessionData";
import { stateTable, type StateFormat } from "./app/stateTable";
import { RemoteSession } from "./app/remoteSession";
import { CLIFFORD_ALIASES, CLIFFORDS } from "./core/clifford";
import { describeVop } from "./core/stabilizerGraph";
import { toPyzxJSON, toTikz, zxDiagram, type ZXDiagram } from "./core/zxExport";
import { GraphView, type LabelMode, type NodeStyle } from "./app/graphView";
import {
  DEFAULT_PRESET,
  PRESETS,
  UI_COLORS,
  VOP_NAMES,
  cloneTheme,
  luminance,
  matchPreset,
  parseTheme,
  type Theme,
} from "./app/palette";
import { OUTLINES, SHAPES, svgOutline, type Outline, type QubitStyle, type Shape } from "./app/qubitStyles";
import { ContextMenu, type MenuItem } from "./app/contextMenu";
import { SHARE_KEY, decodeShareData, encodeShareHash } from "./app/shareLink";
import type { LayoutName } from "./app/layouts";
import { GRAPHSIM_DOCS, versionRows, versionText } from "./app/version";
import { initTooltips } from "./app/tooltips";
import { setupCodeTabs, type CodeTabs } from "./app/codeTabs";
import { setupLossTab, type LossTab } from "./app/lossTab";
import { setupSplitView, type SplitView } from "./app/splitView";
import { GRAPH_CODES, LOSS_DECODING } from "./features";
import { STIM_EXAMPLES, layerEnds, type ShotNoise, type SteppedCircuit, type StepNoise } from "./core/stimData";
import { noiseBudget, total, type QubitNoise } from "./core/noiseChannels";
import { channelChips, channelHeat, channelSummary, channelTable } from "./app/noiseChannelsView";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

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

/** e.g. "Measures X₁X₂ and Z₁Z₂", for the first and second qubit of each pair. */
function fusionHint(type: FusionType): string {
  const [first, second] = fusionParities(type).map((p) => `${p[0]}₁${p[1]}₂`);
  return `Measures ${first} and ${second} on pairs, in selection order`;
}

/** Toolbar button → operation. Measurement and fusion settings are read at click time. */
function operationFor(id: string): Operation | null {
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

async function main() {
  initTooltips();
  const status = $<HTMLOutputElement>("#status");
  const show = (r: Result) => {
    status.textContent = r.message;
    status.title = r.message;
    status.className = `status ${r.ok ? "ok" : "error"}`;
  };

  // The simulator runs in a Web Worker, so the page stays responsive on large graphs.
  let session: RemoteSession;
  try {
    session = await RemoteSession.start();
  } catch (e) {
    show({ ok: false, message: `Error: could not load the simulator (${e instanceof Error ? e.message : e})` });
    return;
  }
  const view = new GraphView($("#canvas"), () => session);
  let clipboard: number[] = [];

  // Edits made while the worker is still on the last one wait their turn, so
  // pressing N twice quickly adds two qubits. Each runs only once the one
  // before it has been drawn, so it reads the selection as it is by then.
  const queued: (() => void)[] = [];
  const whenFree = (fn: () => void) => {
    if (!session.busy && !queued.length) fn();
    else if (queued.length < 100) queued.push(fn);
  };

  // While the worker runs an operation: after a moment show "Working…" with a
  // Cancel button, and stop nodes being dragged (the result redraws them).
  const busyBox = $("#busy");
  let busyTimer: ReturnType<typeof setTimeout> | undefined;
  session.onBusyChange = (busy) => {
    clearTimeout(busyTimer);
    view.cy.autoungrabify(busy);
    $("#canvas").setAttribute("aria-busy", String(busy));
    if (busy) busyTimer = setTimeout(() => (busyBox.hidden = false), 300);
    else {
      busyBox.hidden = true;
      // Start the next queued edit once the last result has been drawn.
      setTimeout(() => {
        if (queued.length && !session.busy) queued.shift()!();
      });
    }
  };
  $("#busy-cancel").addEventListener("click", () => {
    queued.length = 0;
    void run(session.cancel());
  });

  // Cytoscape only notices window resizes; the canvas also changes size with the panel.
  new ResizeObserver(() => view.cy.resize()).observe($("#canvas"));

  // ------------------------------------------------------------ refresh UI

  const menu = new ContextMenu();
  // Filled in with the Styles tab controls below.
  let renderStyles = () => {};
  // Filled in with the circuit stepper below: leaves the stepper if the graph was edited.
  let checkCircuit = () => {};
  let renderCircuit = () => {};
  // Filled in with the circuit stepper below: the noise-channel halos, before the graph is drawn.
  let applyChannelHeat = () => {};
  // Filled in with the Code and LC tabs below (lossTab stays null without LOSS_DECODING).
  let codeTabs: CodeTabs | null = null;
  let lossTab: LossTab | null = null;
  let splitView: SplitView | null = null;

  // Filled in with the Notation tab controls below.
  let switchToVopMode = (_reason: string) => {};

  const refresh = (keep: number[] = view.selectedQubits) => {
    // A stabilizer graph too large to draw: switch to VOP mode rather than
    // computing it again after every edit (it redraws once the worker answers).
    if (view.nodeStyle === "stabilizer" && session.drawingTooLarge) return switchToVopMode(session.drawingError ?? "");
    menu.close();
    checkCircuit();
    lossTab?.render();
    codeTabs?.render();
    splitView?.render();
    applyChannelHeat();
    view.render(keep);
    renderStyles();
    $<HTMLButtonElement>("#undo").disabled = !session.canUndo;
    $<HTMLButtonElement>("#redo").disabled = !session.canRedo;
    $<HTMLTextAreaElement>("#log-output").value = session.log.join("\n");
    renderStateTable();
    renderCircuit();
    scheduleShareLink();
  };

  // Keep the address bar's #graph= link in step with the drawing, so the
  // page's own URL rebuilds it. Updated shortly after each change; replacing
  // the hash this way adds no history entry and fires no hashchange.
  let shareReady = false;
  let shareTimer: ReturnType<typeof setTimeout> | undefined;
  let shareSeq = 0;
  const updateShareLink = async () => {
    const seq = ++shareSeq;
    const empty = session.state.numNodes === 0;
    const hash = empty ? "" : await encodeShareHash(session);
    if (seq !== shareSeq) return; // A newer update is on its way.
    const url = new URL(location.href);
    url.hash = hash;
    const next = hash ? url.toString() : url.toString().replace(/#$/, "");
    if (next !== location.href) history.replaceState(history.state, "", next);
  };
  function scheduleShareLink() {
    if (!shareReady) return;
    clearTimeout(shareTimer);
    // Encoding a large graph takes a while, so wait for a pause in the editing.
    const large = session.state.numNodes + session.state.edges().length > 5000;
    shareTimer = setTimeout(() => void updateShareLink(), large ? 2000 : 250);
  }
  view.onPositionsChange = scheduleShareLink;

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  /** Status bar text for the selection: counts only, however many qubits are selected. */
  const renderSelectionText = () => {
    const q = view.selectedQubits.length;
    const e = view.selectedEdges.length;
    const parts: string[] = [];
    if (q || e) {
      // Box select picks qubits only, so count the edges among them too.
      const edges = q ? view.edgesInSelection : e;
      parts.push(`Selected ${plural(q, "qubit")} and ${plural(edges, "edge")}`);
    } else parts.push(`${session.state.numNodes} qubits · click to select, Ctrl/⌘-click to add`);
    if (view.rewrites === null) parts.push(`${session.drawingError ?? "could not draw the stabilizer graph"}, showing VOPs`);
    else if (view.rewrites.length) parts.push(`drawn after ${plural(view.rewrites.length, "local complementation")}`);
    $("#selection").textContent = parts.join(" · ");
  };

  view.onSelectionChange = () => {
    renderSelectionText();
    updateQubitControls();
    codeTabs?.selectionChanged();
  };
  let updateQubitControls = () => {};

  /** How the State tab and its CSV describe the state: the way the graph is drawn. */
  const stateFormat = (): StateFormat => {
    if (view.nodeStyle !== "stabilizer" || !session.drawing) return "vop";
    return view.zxColors ? "zx" : view.showPhases ? "phases" : "stabilizer";
  };

  const renderStateTable = () => {
    const panelOpen = !$("#panel").hidden && !$('#panel .tab[data-tab="state"]').hidden;
    if (!panelOpen) return;
    const s = session.state;
    const n = s.numNodes;
    const limit = 300;
    const { format, headers, rows } = stateTable(
      stateFormat(),
      { vops: s.vertexOperators, adjacency: s.adjacencyList, stabilizers: n <= limit ? s.stabilizers : null },
      session.drawing,
      limit,
    );
    const drawing = format === "vop" ? null : session.drawing;
    const parts = [`${{ vop: "Vertex operators", stabilizer: "Stabilizer graph", phases: "Stabilizer graph", zx: "ZX diagram" }[format]}: ${plural(n, "qubit")}, ${plural((drawing?.edges ?? s.edges()).length, "edge")}.`];
    if (drawing?.rewrites.length) parts.push(`Same state as the stored graph, after ${plural(drawing.rewrites.length, "local complementation")}.`);
    if (format === "zx") parts.push("Edges between spiders of the same colour are Hadamard edges, the others plain wires.");
    if (n > limit) parts.push(`Showing the first ${limit}.`);
    $("#state-summary").textContent = parts.join(" ");
    $("#state-table thead tr").replaceChildren(
      ...headers.map((text) => {
        const th = document.createElement("th");
        th.textContent = text;
        return th;
      }),
    );
    const body = $("#state-table tbody");
    body.replaceChildren(
      ...rows.map((row, i) => {
        const tr = document.createElement("tr");
        const mark = session.markOf[i];
        const lost = mark === "lost";
        row.forEach((text, k) => {
          const td = document.createElement("td");
          td.textContent = lost && headers[k] === "Stabilizer" ? "lost" : text;
          if (headers[k] === "VOP" || headers[k] === "Stabilizer") td.className = "font-monospace";
          tr.append(td);
        });
        if (lost) tr.className = "lost";
        else if (mark) {
          // Z noise from a lost fusion: click the row (or its Z button) to switch it on or off.
          const flipped = mark === "flipped";
          tr.className = "noisy";
          tr.title = `Z noise from a lost fusion: ${flipped ? "flipped" : "not flipped"}. Click to ${flipped ? "remove the flip" : "flip"}.`;
          const z = tr.cells[0].appendChild(document.createElement("button"));
          z.type = "button";
          z.className = "noise-flip";
          z.textContent = "Z";
          z.setAttribute("aria-label", `Z noise on qubit ${i}`);
          z.setAttribute("aria-pressed", String(flipped));
          tr.addEventListener("click", () => {
            // Dragging over a stabilizer to copy it is not a click.
            if (!getSelection()?.toString()) whenFree(() => void run(session.flipNoise(i)));
          });
        }
        return tr;
      }),
    );
  };

  /** Show an operation's result and redraw if it changed anything. */
  const run = async (pending: Result | Promise<Result>, keep?: number[]): Promise<Result> => {
    const r = await pending;
    show(r);
    if (r.ok) refresh(keep);
    return r;
  };

  const apply = (op: Operation) => {
    // In the stabilizer graph, edge tools and rewrites act on the graph as drawn.
    if (view.nodeStyle === "stabilizer" && (op.kind === "edges" || op.kind === "addNode" || op.kind === "pivot" || (op.kind === "single" && op.gate === "LCR")))
      op = { ...op, drawn: true };
    whenFree(() => {
      const sel = view.selectedQubits;
      // Keep the selection unless qubits were removed (indices shift).
      void run(session.apply(op, sel, view.selectedEdges), op.kind === "removeNodes" ? [] : sel);
    });
  };
  const undo = () => whenFree(() => void run(session.undo()));
  const redo = () => whenFree(() => void run(session.redo()));

  // ------------------------------------------------------------ toolbar

  document.querySelectorAll<HTMLButtonElement>("[data-op]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const op = operationFor(btn.dataset.op!);
      if (op) apply(op);
    });
  });

  $("#undo").addEventListener("click", undo);
  $("#redo").addEventListener("click", redo);

  // ------------------------------------------------------------ format panel

  // Docked on the right like a desktop app's format panel: State, Notation,
  // Styles and other tabs that can each be closed, a drag handle to resize it,
  // and its width, open state and closed tabs kept in local storage.
  const PANEL_KEY = "graphsim-wasm.panel";
  const PANEL_DEFAULT_W = 320;
  const panel = $("#panel");
  const resizer = $("#panel-resizer");
  const panelPrefs = { open: window.innerWidth > 700, width: PANEL_DEFAULT_W, tab: "state", closed: [] as string[] };
  try {
    Object.assign(panelPrefs, JSON.parse(localStorage.getItem(PANEL_KEY) ?? "{}"));
  } catch {
    // Ignore unreadable storage.
  }
  const savePanel = () => {
    try {
      localStorage.setItem(PANEL_KEY, JSON.stringify(panelPrefs));
    } catch {
      // Storage unavailable: the layout lasts for this page only.
    }
  };
  const clampWidth = (w: number) => Math.round(Math.min(Math.max(w, 240), Math.max(240, window.innerWidth * 0.7)));
  const setPanelWidth = (w: number, save = true) => {
    panelPrefs.width = clampWidth(w);
    document.documentElement.style.setProperty("--panel-w", `${panelPrefs.width}px`);
    resizer.setAttribute("aria-valuenow", String(panelPrefs.width));
    if (save) savePanel();
  };
  const setPanelOpen = (open: boolean) => {
    panel.hidden = resizer.hidden = !open;
    panelPrefs.open = open;
    $("#toggle-panel").setAttribute("aria-pressed", String(open));
    savePanel();
    renderStateTable();
    if (open && codeTabs) {
      lossTab?.render();
      codeTabs.render();
      view.render(view.selectedQubits);
    }
  };
  // Tabs of features this build leaves out (see features.ts). Their sections
  // stay in the page, hidden, as only these buttons open them.
  if (!GRAPH_CODES) $('#panel [role=tab][data-tab="code"]').remove();
  if (!LOSS_DECODING) $('#panel [role=tab][data-tab="loss"]').remove();
  const tabButtons = [...panel.querySelectorAll<HTMLButtonElement>("[role=tab]")];
  const isClosed = (b: HTMLButtonElement) => panelPrefs.closed.includes(b.dataset.tab!);
  /** Show a tab, reopening it if it was closed. */
  const selectTab = (name: string) => {
    panelPrefs.closed = panelPrefs.closed.filter((t) => t !== name);
    for (const b of tabButtons) {
      const active = b.dataset.tab === name;
      b.setAttribute("aria-selected", String(active));
      b.classList.toggle("active", active);
      b.parentElement!.classList.toggle("active", active);
      b.parentElement!.hidden = isClosed(b);
    }
    $("#reopen-tab").hidden = !tabButtons.some(isClosed);
    panel.querySelectorAll<HTMLElement>(".tab").forEach((t) => (t.hidden = t.dataset.tab !== name));
    panelPrefs.tab = name;
    savePanel();
    renderStateTable();
    renderCircuit();
    if (codeTabs) {
      lossTab?.render();
      codeTabs.render();
      view.render(view.selectedQubits);
    }
  };
  const openPanel = (tab?: string) => {
    if (tab) selectTab(tab);
    setPanelOpen(true);
  };
  const closePanel = () => setPanelOpen(false);
  /** Close a tab. If it was showing, the next one takes its place, or the one before. */
  const closeTab = (name: string) => {
    const open = tabButtons.filter((b) => !isClosed(b));
    // The last tab goes with the panel, so the panel is never empty when it comes back.
    if (open.length <= 1) return closePanel();
    const at = open.findIndex((b) => b.dataset.tab === name);
    panelPrefs.closed.push(name);
    const next = panelPrefs.tab === name ? (open[at + 1] ?? open[at - 1]).dataset.tab! : panelPrefs.tab;
    selectTab(next);
    tabButtons.find((b) => b.dataset.tab === next)!.focus();
  };
  const togglePanel = () => setPanelOpen(!panelPrefs.open);
  $("#toggle-panel").addEventListener("click", togglePanel);
  $("#close-panel").addEventListener("click", closePanel);
  for (const b of tabButtons) {
    b.addEventListener("click", () => selectTab(b.dataset.tab!));
    // The × sits beside the tab's button, as a button can't hold another one.
    const item = document.createElement("div");
    item.className = "tab-item";
    item.setAttribute("role", "presentation");
    const close = document.createElement("button");
    close.type = "button";
    close.className = "btn-close";
    close.title = `Close the ${b.textContent} tab`;
    close.setAttribute("aria-label", close.title);
    close.addEventListener("click", () => closeTab(b.dataset.tab!));
    b.replaceWith(item);
    item.append(b, close);
  }
  const reopenMenu = new ContextMenu();
  const reopenButton = $("#reopen-tab");
  reopenMenu.ignore = reopenButton;
  reopenMenu.onClosed = () => reopenButton.setAttribute("aria-expanded", "false");
  reopenButton.addEventListener("click", () => {
    if (reopenMenu.isOpen) return reopenMenu.close();
    const r = reopenButton.getBoundingClientRect();
    const items = tabButtons.filter(isClosed).map((b): MenuItem => ({ label: b.textContent!, run: () => openPanel(b.dataset.tab) }));
    const reopenAll = () => {
      panelPrefs.closed = [];
      selectTab(panelPrefs.tab);
    };
    if (items.length > 1) items.push({ kind: "separator" }, { label: "Reopen all", run: reopenAll });
    reopenMenu.open(items, r.left, r.bottom + 1);
    reopenButton.setAttribute("aria-expanded", "true");
  });

  resizer.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    resizer.classList.add("dragging");
    const startX = e.clientX;
    const startW = panelPrefs.width;
    const move = (m: PointerEvent) => setPanelWidth(startW + startX - m.clientX, false);
    const up = () => {
      resizer.classList.remove("dragging");
      resizer.removeEventListener("pointermove", move);
      resizer.removeEventListener("pointerup", up);
      resizer.removeEventListener("pointercancel", up);
      savePanel();
    };
    resizer.addEventListener("pointermove", move);
    resizer.addEventListener("pointerup", up);
    resizer.addEventListener("pointercancel", up);
  });
  resizer.addEventListener("dblclick", () => setPanelWidth(PANEL_DEFAULT_W));
  resizer.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 64 : 16;
    if (e.key === "ArrowLeft") setPanelWidth(panelPrefs.width + step);
    else if (e.key === "ArrowRight") setPanelWidth(panelPrefs.width - step);
    else return;
    e.preventDefault();
  });
  window.addEventListener("resize", () => setPanelWidth(panelPrefs.width, false));
  resizer.setAttribute("aria-valuemin", "240");
  setPanelWidth(panelPrefs.width, false);
  if (!Array.isArray(panelPrefs.closed)) panelPrefs.closed = [];
  // The saved tab, unless this build leaves it out.
  const openTabs = tabButtons.filter((b) => !isClosed(b)).map((b) => b.dataset.tab!);
  selectTab(openTabs.includes(panelPrefs.tab) ? panelPrefs.tab : (openTabs[0] ?? "state"));
  setPanelOpen(panelPrefs.open);

  // ------------------------------------------------------------ dialogs

  const openDialog = (id: string) => {
    document.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach((d) => d.close());
    const d = $<HTMLDialogElement>(`#dialog-${id}`);
    d.showModal();
    return d;
  };
  document.querySelectorAll<HTMLDialogElement>("dialog").forEach((d) => {
    d.querySelector("[data-close]")?.addEventListener("click", () => d.close());
    // A click on the backdrop (outside the box) closes it.
    d.addEventListener("click", (e) => {
      if (e.target !== d) return;
      const r = d.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (!inside) d.close();
    });
  });

  // Load
  const loadText = async (text: string, layout = true) => {
    const r = await session.loadText(text);
    show(r);
    if (!r.ok) return false;
    const dialog = $<HTMLDialogElement>("#dialog-load");
    if (dialog.open) dialog.close();
    refresh([]);
    const hasPositions = text.trim().startsWith("{") || text.trim().startsWith("[");
    if (layout && !hasPositions && session.state.numNodes > 0) {
      view.runLayout(session.state.numNodes > 300 ? "grid" : "force");
    } else view.fit();
    return true;
  };

  $("#load-button").addEventListener("click", () => void loadText($<HTMLTextAreaElement>("#load-input").value));
  const resetGraph = () => {
    if (session.state.numNodes > 0 && !confirm("Clear the graph? You can undo this.")) return;
    run(session.reset(), []);
  };
  const loadExample = (script: string) => {
    $<HTMLTextAreaElement>("#load-input").value = script;
    void loadText(script);
  };

  const readFile = async (file: File) => {
    if (file.size > 20 * 1024 * 1024) return show({ ok: false, message: "Error: file is larger than 20 MB" });
    if (/\.stim$/i.test(file.name)) return openStim(await file.text());
    await loadText(await file.text());
  };
  /** Add the graph in a JSON file to the current one (see Session.importJSON). */
  const importFile = async (file: File) => {
    if (file.size > 20 * 1024 * 1024) return show({ ok: false, message: "Error: file is larger than 20 MB" });
    const name = file.name.replace(/\.json$/i, "");
    const before = session.state.numNodes;
    const r = await session.importJSON(await file.text(), name);
    show(r);
    if (!r.ok) return;
    const dialog = $<HTMLDialogElement>("#dialog-load");
    if (dialog.open) dialog.close();
    const added = [...Array(session.state.numNodes - before).keys()].map((i) => before + i);
    refresh(added);
    view.fit();
  };
  $<HTMLInputElement>("#import-input").addEventListener("change", (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) void importFile(f);
    (e.target as HTMLInputElement).value = "";
  });
  $<HTMLInputElement>("#file-input").addEventListener("change", (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) void readFile(f);
    (e.target as HTMLInputElement).value = "";
  });

  const dropHint = $("#drop-hint");
  window.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    dropHint.hidden = false;
  });
  window.addEventListener("dragleave", (e) => {
    if (e.relatedTarget === null) dropHint.hidden = true;
  });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dropHint.hidden = true;
    const f = e.dataTransfer?.files?.[0];
    if (f) void readFile(f);
  });

  // Move log
  const copyText = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      show({ ok: true, message: `Copied ${what}` });
    } catch {
      show({ ok: false, message: "Error: the browser did not allow copying" });
    }
  };
  // Help > Version
  const versionBody = $<HTMLTableSectionElement>("#version-rows");
  for (const row of versionRows(navigator.userAgent)) {
    const tr = versionBody.insertRow();
    tr.insertCell().textContent = row.label;
    const cell = tr.insertCell();
    if (row.href) {
      const a = cell.appendChild(document.createElement("a"));
      a.href = row.href;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = row.value;
    } else cell.textContent = row.value;
  }
  $("#copy-version").addEventListener("click", () => void copyText(versionText(navigator.userAgent), "the version details"));

  $("#copy-log").addEventListener("click", () => void copyText(session.log.join("\n"), "the move log"));
  $("#log-to-input").addEventListener("click", () => {
    $<HTMLTextAreaElement>("#load-input").value = session.log.join("\n");
    openDialog("load");
  });
  const copyShareLink = async () => {
    const url = new URL(location.href);
    url.hash = await encodeShareHash(session);
    void copyText(url.toString(), "a link that rebuilds this graph");
  };
  $("#copy-link").addEventListener("click", () => void copyShareLink());

  // View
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
  switchToVopMode = (reason) => {
    const before = status.textContent ?? "";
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
  // The stabilizer graph is the default; a stored choice of VOP colours wins.
  let storedStyle: string | null = null;
  try {
    storedStyle = localStorage.getItem(NODE_STYLE_KEY);
  } catch {
    // Ignore unreadable storage.
  }
  await setNodeStyle(storedStyle === "vop" ? "vop" : "stabilizer");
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
  let zxStored: string | null = null;
  try {
    zxStored = localStorage.getItem(ZX_KEY);
  } catch {
    // Ignore unreadable storage.
  }
  setZxColors(zxStored !== "0");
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
  try {
    if (localStorage.getItem(PHASES_KEY) === "1") setShowPhases(true);
  } catch {
    // Ignore unreadable storage.
  }

  // ------------------------------------------------------------ styles and labels

  /** A small SVG picture of a style, for lists and menus. */
  const styleSwatch = (st: QubitStyle, size = 16) => {
    const t = view.colors;
    const r = size / 2 - 2;
    const body = svgOutline(st.shape, st.outline, size / 2, size / 2, r, t.border, st.fill ?? "#ffffff").replace(
      /stroke-width="([\d.]+)"/g,
      (_, w) => `stroke-width="${Math.min(1.5, Number(w))}"`,
    );
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">${body}</svg>`;
  };

  let editing: string | null = null;
  const shapeSelect = $<HTMLSelectElement>("#style-shape");
  const outlineSelect = $<HTMLSelectElement>("#style-outline");
  for (const [k, label] of Object.entries(SHAPES)) shapeSelect.add(new Option(label, k));
  for (const [k, label] of Object.entries(OUTLINES)) outlineSelect.add(new Option(label, k));

  const editStyle = (id: string | null) => {
    editing = id;
    renderStyles();
    if (id) {
      openPanel("styles");
      $<HTMLInputElement>("#style-name").focus();
    }
  };
  const updateEditing = (fields: Partial<Omit<QubitStyle, "id">>) => {
    if (editing) run(session.updateStyle(editing, fields));
  };
  $<HTMLInputElement>("#style-name").addEventListener("change", (e) => updateEditing({ name: (e.target as HTMLInputElement).value }));
  shapeSelect.addEventListener("change", () => updateEditing({ shape: shapeSelect.value as Shape }));
  outlineSelect.addEventListener("change", () => updateEditing({ outline: outlineSelect.value as Outline }));
  $<HTMLInputElement>("#style-fixed").addEventListener("change", (e) =>
    updateEditing({ fill: (e.target as HTMLInputElement).checked ? $<HTMLInputElement>("#style-fill").value : null }),
  );
  $<HTMLInputElement>("#style-fill").addEventListener("change", (e) => updateEditing({ fill: (e.target as HTMLInputElement).value }));
  $<HTMLInputElement>("#style-label").addEventListener("change", (e) => updateEditing({ label: (e.target as HTMLInputElement).value }));
  $("#style-done").addEventListener("click", () => editStyle(null));
  $("#style-delete").addEventListener("click", () => {
    if (!editing) return;
    const id = editing;
    editing = null;
    run(session.deleteStyle(id));
  });
  $("#style-select-qubits").addEventListener("click", () => editing && selectStyle(editing));
  $("#style-add").addEventListener("click", () => addStyle());

  const addStyle = async (qubits: number[] = []) => {
    const r = await session.addStyle();
    await run(r);
    if (!r.ok || !r.id) return;
    if (qubits.length) await run(session.assignStyle(qubits, r.id), qubits);
    editStyle(r.id);
  };
  const selectStyle = (id: string) => {
    const qs = session.qubitsWithStyle(id);
    view.clearSelection();
    for (const q of qs) view.cy.getElementById(String(q)).select();
    show({ ok: true, message: qs.length ? `Selected ${qs.length} qubit(s) with style ${session.styleById(id)?.name}` : "No qubit has this style" });
  };

  renderStyles = () => {
    if (editing && !session.styleById(editing)) editing = null;
    $("#style-list").replaceChildren(
      ...session.styles.map((st) => {
        const row = document.createElement("div");
        row.className = "style-row";
        const pic = document.createElement("span");
        pic.innerHTML = styleSwatch(st, 20);
        const name = document.createElement("span");
        name.className = "style-name";
        const count = session.qubitsWithStyle(st.id).length;
        name.innerHTML = "";
        name.append(st.name, " ");
        const small = document.createElement("span");
        small.className = "style-count";
        small.textContent = `${count} qubit${count === 1 ? "" : "s"}${st.fill ? " · fixed colour" : ""}`;
        name.append(small);
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "btn btn-sm btn-outline-primary";
        edit.textContent = editing === st.id ? "Editing" : "Edit";
        edit.disabled = editing === st.id;
        edit.title = `Edit the ${st.name} style`;
        edit.addEventListener("click", () => editStyle(st.id));
        row.append(pic, name, edit);
        return row;
      }),
    );
    const st = session.styleById(editing);
    $("#style-editor").hidden = !st;
    if (st) {
      $<HTMLInputElement>("#style-name").value = st.name;
      shapeSelect.value = st.shape;
      outlineSelect.value = st.outline;
      $<HTMLInputElement>("#style-fixed").checked = st.fill !== null;
      $<HTMLInputElement>("#style-fill").value = st.fill ?? "#cbd5e1";
      $<HTMLInputElement>("#style-label").value = st.label;
    }
    updateQubitControls();
  };

  /** The value all of `qs` share, or undefined if they differ. */
  const common = <T,>(qs: number[], f: (q: number) => T): T | undefined => {
    const vals = new Set(qs.map(f));
    return vals.size === 1 ? [...vals][0] : undefined;
  };

  const qubitStyle = $<HTMLSelectElement>("#qubit-style");
  const qubitLabel = $<HTMLInputElement>("#qubit-label");
  updateQubitControls = () => {
    const qs = view.selectedQubits;
    const none = qs.length === 0;
    qubitStyle.replaceChildren(new Option(none ? "Select qubits first" : "None", ""), ...session.styles.map((st) => new Option(st.name, st.id)));
    const shared = common(qs, (q) => session.styleOf[q] ?? null);
    if (!none && shared === undefined) qubitStyle.add(new Option("(mixed)", "mixed"), 0);
    qubitStyle.value = none ? "" : shared === undefined ? "mixed" : (shared ?? "");
    const label = common(qs, (q) => session.labelOf[q] ?? null);
    if (document.activeElement !== qubitLabel) qubitLabel.value = label ?? "";
    for (const el of [qubitStyle, qubitLabel, $<HTMLButtonElement>("#qubit-label-apply"), $<HTMLButtonElement>("#qubit-label-clear")])
      (el as HTMLInputElement).disabled = none;
  };
  qubitStyle.addEventListener("change", () => {
    if (qubitStyle.value === "mixed") return;
    run(session.assignStyle(view.selectedQubits, qubitStyle.value || null));
  });
  const applyLabel = () => run(session.setLabel(view.selectedQubits, qubitLabel.value));
  $("#qubit-label-apply").addEventListener("click", applyLabel);
  qubitLabel.addEventListener("keydown", (e) => e.key === "Enter" && applyLabel());
  $("#qubit-label-clear").addEventListener("click", () => {
    qubitLabel.value = "";
    run(session.setLabel(view.selectedQubits, null));
  });

  // ------------------------------------------------------------ groups

  const qubitGroup = $<HTMLSelectElement>("#qubit-group");
  const groupSelection = (qs = view.selectedQubits) => {
    if (!qs.length) return show({ ok: false, message: "Select one or more qubits to group" });
    run(session.group(qs), qs);
  };
  const ungroupSelection = (qs = view.selectedQubits) => {
    if (!qs.length) return show({ ok: false, message: "Select the qubits to ungroup" });
    run(session.ungroup(qs), qs);
  };
  const selectGroup = (id: string) => {
    const qs = session.qubitsInGroup(id);
    view.clearSelection();
    for (const q of qs) view.cy.getElementById(String(q)).select();
    show({ ok: true, message: `Selected ${session.groupById(id)?.name} (${qs.length} qubit${qs.length === 1 ? "" : "s"})` });
  };
  /** The groups of `qs`, each once, in qubit order. */
  const groupsOf = (qs: number[]) => [...new Set(qs.map((q) => session.groupOf[q]).filter((g): g is string => g != null))];

  const renderGroups = () => {
    $("#group-empty").hidden = session.groups.length > 0;
    $("#group-list").replaceChildren(
      ...session.groups.map((g) => {
        const row = document.createElement("div");
        row.className = "group-row";
        const color = document.createElement("input");
        color.type = "color";
        color.className = "form-control form-control-sm form-control-color";
        color.value = g.color;
        color.title = `Box colour of ${g.name}`;
        color.addEventListener("change", () => run(session.updateGroup(g.id, { color: color.value })));
        const nameWrap = document.createElement("label");
        nameWrap.className = "group-name";
        const name = document.createElement("input");
        name.type = "text";
        name.className = "form-control form-control-sm";
        name.value = g.name;
        name.maxLength = 24;
        name.spellcheck = false;
        name.setAttribute("aria-label", "Group name");
        name.addEventListener("change", async () => {
          const r = await session.updateGroup(g.id, { name: name.value });
          if (r.ok) void run(r);
          else name.value = g.name;
        });
        name.addEventListener("keydown", (e) => e.key === "Enter" && name.blur());
        const count = document.createElement("span");
        count.className = "style-count";
        const n = session.qubitsInGroup(g.id).length;
        count.textContent = `${n} qubit${n === 1 ? "" : "s"}`;
        nameWrap.append(name, count);
        const select = document.createElement("button");
        select.type = "button";
        select.className = "btn btn-sm btn-outline-primary";
        select.textContent = "Select";
        select.title = "Select the qubits in this group";
        select.addEventListener("click", () => selectGroup(g.id));
        const del = document.createElement("button");
        del.type = "button";
        del.className = "btn btn-sm btn-outline-danger";
        del.textContent = "Ungroup";
        del.title = "Delete this group; its qubits stay";
        del.addEventListener("click", () => run(session.deleteGroup(g.id)));
        row.append(color, nameWrap, select, del);
        return row;
      }),
    );
    updateGroupControls();
  };

  const updateGroupControls = () => {
    const qs = view.selectedQubits;
    const none = qs.length === 0;
    $<HTMLButtonElement>("#group-selection").disabled = none;
    $<HTMLButtonElement>("#ungroup-selection").disabled = qs.every((q) => session.groupOf[q] == null);
    qubitGroup.replaceChildren(
      new Option(none ? "Select qubits first" : "None", ""),
      ...session.groups.map((g) => new Option(g.name, g.id)),
      new Option("New group", "new"),
    );
    const shared = common(qs, (q) => session.groupOf[q] ?? null);
    if (!none && shared === undefined) qubitGroup.add(new Option("(mixed)", "mixed"), 0);
    qubitGroup.value = none ? "" : shared === undefined ? "mixed" : (shared ?? "");
    qubitGroup.disabled = none;
  };
  qubitGroup.addEventListener("change", () => {
    const qs = view.selectedQubits;
    const v = qubitGroup.value;
    if (v === "mixed") return;
    if (v === "new") groupSelection(qs);
    else if (v === "") ungroupSelection(qs);
    else run(session.addToGroup(qs, v), qs);
  });
  $("#group-selection").addEventListener("click", () => groupSelection());
  $("#ungroup-selection").addEventListener("click", () => ungroupSelection());

  {
    const renderStylesOnly = renderStyles;
    renderStyles = () => {
      renderStylesOnly();
      renderGroups();
    };
    const updateStyleControls = updateQubitControls;
    updateQubitControls = () => {
      updateStyleControls();
      updateGroupControls();
    };
  }

  /** The "Group" submenu for the right-click menu and the Edit menu. */
  const groupMenu = (qs: number[]): MenuItem[] => {
    const mine = groupsOf(qs);
    const shared = common(qs, (q) => session.groupOf[q] ?? null);
    return [
      { label: "Group", shortcut: "G", disabled: !qs.length, run: () => groupSelection(qs) },
      { label: "Ungroup", shortcut: "⇧G", disabled: !mine.length, run: () => ungroupSelection(qs) },
      {
        kind: "submenu",
        label: "Move to group",
        disabled: !qs.length || !session.groups.length,
        items: session.groups.map((g) => ({ label: g.name, checked: shared === g.id, run: () => run(session.addToGroup(qs, g.id), qs) })),
      },
      { label: "Select whole group", disabled: mine.length !== 1, run: () => mine.length === 1 && selectGroup(mine[0]) },
    ];
  };

  /** The six fusions, with the result, outcomes and failure bases set in the toolbar. */
  const fusionItems = (): MenuItem[] =>
    FUSION_TYPES.map((type) => ({
      label: type,
      hint: fusionHint(type),
      run: () => apply(operationFor(`F-${type}`)!),
    }));

  /** The right-click menu's graph code items: the qubits' own transmission (Loss tab), and setting or clearing the code. */
  const codeItems = (qs: number[]): MenuItem[] => {
    const items: MenuItem[] = [{ kind: "separator" }];
    if (LOSS_DECODING && session.codeInput !== null && !qs.includes(session.codeInput)) {
      items.push({
        kind: "input",
        label: "Transmission η",
        value: "",
        placeholder: "0 to 1, empty for the tab's",
        hint: "Enter to apply · for the Loss tab",
        submit: (text) => {
          lossTab?.setTransmission(qs, text);
        },
      });
    }
    if (session.codeInput !== null && qs.length === 1 && qs[0] === session.codeInput) {
      items.push({ label: "Clear code", run: () => codeTabs?.setInput(null) });
    } else {
      items.push({
        label: "Set as code input",
        disabled: qs.length !== 1 || !session.groupOf[qs[0]],
        hint: qs.length === 1 && !session.groupOf[qs[0]] ? "Group the code's qubits first (G)" : "Its group becomes the code (Code tab)",
        run: () => {
          codeTabs?.setInput(qs[0]);
          openPanel("code");
        },
      });
    }
    return items;
  };

  /** Right-click (or long-press) menu: styles, labels, groups and fusions. */
  const openMenu = (q: number | null, x: number, y: number) => {
    if (q !== null && !view.selectedQubits.includes(q)) {
      view.clearSelection();
      view.cy.getElementById(String(q)).select();
    }
    const qs = q === null ? [] : view.selectedQubits;
    const items: MenuItem[] = [];
    if (qs.length) {
      const style = common(qs, (i) => session.styleOf[i] ?? null);
      const own = common(qs, (i) => session.labelOf[i] ?? null);
      items.push(
        { kind: "header", label: qs.length === 1 ? `Qubit ${qs[0]} · VOP ${session.state.vertexOperators[qs[0]]}` : `${qs.length} qubits` },
        {
          kind: "submenu",
          label: "Style",
          items: [
            { label: "None", checked: style === null, run: () => run(session.assignStyle(qs, null)) },
            ...session.styles.map(
              (st): MenuItem => ({
                label: st.name,
                swatch: styleSwatch(st),
                checked: style === st.id,
                hint: st.fill ? "Fixed colour, ignores the VOP" : undefined,
                run: () => run(session.assignStyle(qs, st.id)),
              }),
            ),
            { kind: "separator" },
            { label: "New style from these qubits…", run: () => addStyle(qs) },
            {
              label: "Edit styles…",
              run: () => {
                openPanel("styles");
                editStyle(style ?? null);
              },
            },
          ],
        },
        {
          kind: "input",
          label: "Label",
          value: own ?? "",
          placeholder: qs.length > 1 ? "e.g. q{i}" : "your own text",
          hint: "Enter to apply · {i} is the qubit index",
          submit: (text) => run(session.setLabel(qs, text)),
        },
        { label: "Clear label", disabled: qs.every((i) => session.labelOf[i] == null), run: () => run(session.setLabel(qs, null)) },
        { label: "Clear style", disabled: qs.every((i) => session.styleOf[i] == null), run: () => run(session.assignStyle(qs, null)) },
        ...(qs.some((i) => session.markOf[i] != null)
          ? [{ label: "Clear loss marks", hint: "Removes the lost outline and noise halo; the state stays", run: () => run(session.clearMarks(qs)) } as MenuItem]
          : []),
        { kind: "separator" },
        {
          label: "Select qubits with this style",
          disabled: !style,
          run: () => style && selectStyle(style),
        },
        { kind: "separator" },
        { kind: "submenu", label: "Group", items: [...groupMenu(qs), { kind: "separator" }, { label: "Edit groups…", run: () => openPanel("groups") }] },
        ...(qs.length >= 2 && qs.length % 2 === 0
          ? [{ kind: "separator" } as MenuItem, { kind: "submenu", label: qs.length === 2 ? `Fuse ${qs.join(" and ")}` : "Fuse pairs", items: fusionItems() } as MenuItem]
          : []),
        ...(GRAPH_CODES ? codeItems(qs) : []),
      );
    } else {
      items.push(
        { kind: "header", label: "Styles" },
        { label: "New style…", run: () => addStyle() },
        { label: "Edit styles…", run: () => openPanel("styles") },
        { label: "Edit groups…", run: () => openPanel("groups") },
        { kind: "separator" },
        { label: "Select all", run: () => view.selectAll() },
      );
    }
    menu.open(items, x, y);
  };
  view.onContextMenu = openMenu;
  // The ContextMenu key or Shift+F10 opens the menu for the selection.
  document.addEventListener("keydown", (e) => {
    if (menu.isOpen) return;
    if (!(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) return;
    if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) return;
    e.preventDefault();
    const q = view.selectedQubits[0];
    const p = q === undefined ? null : view.clientPosition(q);
    if (p) openMenu(q, p.x, p.y);
    else {
      const r = $("#canvas").getBoundingClientRect();
      openMenu(null, r.left + r.width / 2, r.top + r.height / 2);
    }
  });

  // Colours: a preset, or any colour changed by hand. Kept in local storage.
  const THEME_KEY = "graphsim-wasm.theme";
  const presetSelect = $<HTMLSelectElement>("#palette-preset");
  for (const [key, { name }] of Object.entries(PRESETS)) presetSelect.add(new Option(name, key));
  const customOption = new Option("Custom", "custom");
  customOption.disabled = true;
  presetSelect.add(customOption);

  const colorInputs = new Map<string, HTMLInputElement>();
  const swatch = (parent: HTMLElement, key: string, label: string) => {
    const wrap = document.createElement("label");
    const input = document.createElement("input");
    input.type = "color";
    input.title = `Colour for ${label}`;
    input.addEventListener("input", () => {
      const t = view.colors;
      if (key.startsWith("vop:")) t.vop[key.slice(4)] = input.value;
      else t[key as keyof typeof UI_COLORS] = input.value;
      applyTheme(t);
    });
    wrap.append(input, label);
    parent.append(wrap);
    colorInputs.set(key, input);
  };
  for (const [key, label] of Object.entries(UI_COLORS)) swatch($("#ui-colors"), key, label);
  for (const vop of VOP_NAMES) swatch($("#legend"), `vop:${vop}`, vop);

  const applyTheme = (t: Theme, save = true) => {
    view.setTheme(t);
    const root = document.documentElement.style;
    root.setProperty("--graph-bg", t.background);
    const dark = luminance(t.background) < 0.2;
    root.setProperty("--grid-minor-line", dark ? "rgba(255, 255, 255, 0.04)" : "rgba(0, 0, 0, 0.03)");
    root.setProperty("--grid-major-line", dark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.07)");
    root.setProperty("--swatch-border", t.border);
    for (const [key, input] of colorInputs) {
      input.value = key.startsWith("vop:") ? t.vop[key.slice(4)] : t[key as keyof typeof UI_COLORS];
    }
    presetSelect.value = matchPreset(t) ?? "custom";
    if (!save) return;
    try {
      if (matchPreset(t) === DEFAULT_PRESET) localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, JSON.stringify(t));
    } catch {
      // Storage can be unavailable (private mode); the colours still apply.
    }
  };

  presetSelect.addEventListener("change", () => {
    const preset = PRESETS[presetSelect.value];
    if (preset) applyTheme(cloneTheme(preset.theme));
  });
  $("#palette-reset").addEventListener("click", () => applyTheme(cloneTheme(PRESETS[DEFAULT_PRESET].theme)));
  $("#palette-save").addEventListener("click", () => download("palette.json", JSON.stringify(view.colors, null, 1), "application/json"));
  $<HTMLInputElement>("#palette-file").addEventListener("change", async (e) => {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = "";
    if (!f) return;
    try {
      applyTheme(parseTheme(JSON.parse(await f.text())));
      show({ ok: true, message: `Loaded colours from ${f.name}` });
    } catch {
      show({ ok: false, message: "Error: that file is not a palette JSON file" });
    }
  });

  let saved: Theme = cloneTheme(PRESETS[DEFAULT_PRESET].theme);
  try {
    const raw = localStorage.getItem(THEME_KEY);
    if (raw) saved = parseTheme(JSON.parse(raw));
  } catch {
    // Ignore unreadable storage and use the default.
  }
  applyTheme(saved, false);

  // Help: table of the 24 vertex operators.
  $("#clifford-table tbody").replaceChildren(
    ...CLIFFORDS.map(({ name, sh, gates, conj }) => {
      const alias = CLIFFORD_ALIASES[name];
      const tr = document.createElement("tr");
      for (const text of [alias ? `${name} (${alias})` : name, gates, sh, ...conj.map((c) => c.replace("-", "−")), describeVop(name)]) {
        const td = document.createElement("td");
        td.textContent = text;
        tr.append(td);
      }
      return tr;
    }),
  );

  // Export
  const download = (name: string, data: string, type: string) => {
    const a = document.createElement("a");
    a.href = data.startsWith("data:") ? data : URL.createObjectURL(new Blob([data], { type }));
    a.download = name;
    a.click();
    if (!data.startsWith("data:")) setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  /** The current state as a ZX diagram (its stabilizer graph in ZX colours), at the drawn positions. */
  const exportZX = async (save: (d: ZXDiagram) => void) => {
    try {
      save(zxDiagram(await session.stabilizerGraph(), session.positions));
    } catch (e) {
      show({ ok: false, message: `Error: ${(e as Error).message}` });
    }
  };
  const exporters: Record<string, () => void> = {
    json: () => download("clustersim.json", JSON.stringify(session.toJSON(), null, 1), "application/json"),
    txt: () => download("clustersim.txt", session.log.join("\n") + "\n", "text/plain"),
    svg: () => download("clustersim.svg", view.svg(), "image/svg+xml"),
    png: () => download("clustersim.png", view.png(), "image/png"),
    csv: () =>
      void session.toCSV(stateFormat()).then(
        (csv) => download("clustersim.csv", csv, "text/csv"),
        (e) => show({ ok: false, message: `Error: ${e instanceof Error ? e.message : e}` }),
      ),
    py: () => download("clustersim.py", session.toPython(), "text/x-python"),
    pyzx: () => void exportZX((d) => download("clustersim.zxg", toPyzxJSON(d), "application/json")),
    tikz: () => void exportZX((d) => download("clustersim.tex", toTikz(d), "application/x-tex")),
  };
  $("#state-csv").addEventListener("click", exporters.csv);
  $("#state-python").addEventListener("click", () => void copyText(session.toPython(), "a Python script that builds this state"));

  // ------------------------------------------------------------ clipboard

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

  // ------------------------------------------------------- Stim circuits

  // An imported circuit is shown one step at a time: each slider position
  // runs the circuit up to that step in graphsim.Circuit (same seed, so the
  // same shot) and shows the state it leaves. Steps don't go on the undo
  // stack; editing the graph by hand leaves the stepper.
  const stepper = $("#stepper");
  const slider = $<HTMLInputElement>("#step-slider");
  const stepLabel = $<HTMLOutputElement>("#step-label");
  const seedInput = $<HTMLInputElement>("#circuit-seed");
  const noiseBox = $<HTMLInputElement>("#circuit-noise");
  const stepBy = $<HTMLSelectElement>("#circuit-step-by");
  const stimInput = $<HTMLTextAreaElement>("#stim-input");
  const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

  let circuit: SteppedCircuit | null = null;
  let circuitSource = "";
  let stepCount = 0;
  let seed = randomSeed();
  let measured: number[] = [];
  /** What noise did in the shot shown, up to its step; null without one. */
  let shotNoise: ShotNoise | null = null;
  /** Slider positions: step counts it can show. */
  let stops: number[] = [0];
  /** The slider is showing a step. The worker clears session.stepping when the graph is edited. */
  let shown = false;
  /** The step to show next, while the worker runs the last one (slider drags are coalesced). */
  let target: { count: number; mode: "show" | "import" } | null = null;
  let stepRunning = false;
  let playTimer: ReturnType<typeof setInterval> | undefined;

  /** The play button's Bootstrap icon and label: play, or pause while playing. */
  const setPlayIcon = (icon: "play" | "pause") => {
    const button = $("#step-play");
    button.querySelector("i")!.className = `bi bi-${icon}-fill`;
    button.setAttribute("aria-label", icon === "play" ? "Play" : "Pause");
  };
  const stopPlaying = () => {
    clearInterval(playTimer);
    playTimer = undefined;
    setPlayIcon("play");
  };
  const leaveStepper = (message?: string) => {
    stopPlaying();
    shown = false;
    stepper.hidden = true;
    if (shotNoise) {
      view.setNoise(null);
      view.render(view.selectedQubits);
    }
    if (message) show({ ok: true, message });
    renderCircuit();
  };
  checkCircuit = () => {
    if (shown && !session.stepping) leaveStepper();
  };

  /** Results from..to as text, marking erased (?) and flipped (!) ones. */
  const outcomeText = (from: number, to: number) =>
    measured
      .slice(from, to)
      .map((b, k) => `${b}${shotNoise?.erased[from + k] ? "?" : shotNoise?.flipped[from + k] ? "!" : ""}`)
      .join("");
  /** One noise event in words, e.g. "Z on 3", "lost 2", "result flipped". */
  const describeNoise = (n: StepNoise) => {
    if (n.gate === "HERALDED_ERASE") return `lost ${n.qubits.join(" ")}`;
    if (!n.paulis) return "result flipped";
    const parts = n.qubits.flatMap((q, k) => (n.paulis[k] === "I" ? [] : [`${n.paulis[k]}${q}`]));
    return n.gate === "HERALDED_PAULI_CHANNEL_1" ? `herald${parts.length ? `, ${parts.join(" ")}` : ""}` : parts.join(" ") || "noise";
  };
  /** Measurement results as spans, erased ones grey and flipped ones amber. */
  const resultSpans = (from: number, to: number): HTMLElement[] =>
    measured.slice(from, to).map((b, k) => {
      const span = document.createElement("span");
      span.textContent = String(b);
      if (shotNoise?.erased[from + k]) {
        span.className = "result-erased";
        span.title = `Result ${from + k}: erased, a qubit was lost`;
      } else if (shotNoise?.flipped[from + k]) {
        span.className = "result-flipped";
        span.title = `Result ${from + k}: flipped by noise`;
      }
      return span;
    });

  /** The "Noise in this shot" paragraph: what the marks on the graph and the results mean. */
  const renderNoiseSummary = () => {
    const out = $("#circuit-noise-summary");
    const sn = shown ? shotNoise : null;
    const carrying = sn ? [...sn.frame].flatMap((p, q) => (p === "I" ? [] : [`${p}${q}`])) : [];
    const erased = sn?.erased.filter(Boolean).length ?? 0;
    const flipped = sn ? sn.flipped.filter((f, i) => f && !sn.erased[i]).length : 0;
    const lines: string[] = [];
    if (sn?.lost.length) lines.push(`Lost (dashed): ${sn.lost.join(", ")}`);
    if (carrying.length) lines.push(`Carrying Pauli noise (amber halo): ${carrying.join(" ")}`);
    if (erased) lines.push(`${plural(erased, "result")} erased (grey, ?)`);
    if (flipped) lines.push(`${plural(flipped, "result")} flipped by noise (amber, !)`);
    out.textContent = lines.length ? lines.join(". ") + "." : "No noise has fired up to this step.";
  };

  const computeStops = () => {
    if (!circuit) return (stops = [0]);
    stops = stepBy.value === "tick" ? layerEnds(circuit) : Array.from({ length: circuit.steps.length + 1 }, (_, i) => i);
    if (stops[stops.length - 1] !== circuit.steps.length) stops.push(circuit.steps.length);
    return stops;
  };
  /** The slider position showing `count` steps: the last stop at or before it. */
  const stopIndex = (count: number) => {
    let i = 0;
    while (i + 1 < stops.length && stops[i + 1] <= count) i++;
    return i;
  };

  /**
   * Show the state after `count` steps. The worker runs the circuit; if the
   * graph was edited since, it brings the circuit back as one undoable load.
   */
  const goToStep = (count: number, mode: "show" | "import" = "show") => {
    if (!circuit) return;
    target = { count: Math.max(0, Math.min(circuit.steps.length, count)), mode: target?.mode === "import" ? "import" : mode };
    if (!stepRunning) void runSteps();
  };
  const runSteps = async () => {
    stepRunning = true;
    while (target && circuit) {
      const { count, mode } = target;
      target = null;
      const c = circuit;
      const before = session.state.numNodes;
      const r = await session.circuitStep(circuitSource, noiseBox.checked, count, seed, mode);
      if (c !== circuit) continue; // Another circuit was imported meanwhile.
      if (!r.ok) {
        stopPlaying();
        show(r);
        continue;
      }
      stepCount = count;
      measured = r.measurements ?? [];
      shotNoise = r.shot ?? null;
      view.setNoise(shotNoise);
      shown = true;
      stepper.hidden = false;
      const step = c.steps[count - 1];
      // Select the qubits the last step (or the last layer, when stepping by layer) acted on.
      const i = stopIndex(count);
      const from = stops[i] === count && i > 0 ? stops[i - 1] : count - 1;
      const touched = new Set(c.steps.slice(Math.max(0, from), count).flatMap((s) => s.qubits));
      refresh([...touched].filter((q) => q < session.state.numNodes));
      if (mode === "import") {
        if (c.coords.some(Boolean)) view.fit();
        else view.runLayout("circle");
      } else if (session.state.numNodes !== before) view.fit();
      const total = c.steps.length;
      slider.max = String(stops.length - 1);
      slider.value = String(stopIndex(count));
      const outcome = step?.measurements ? ` → ${outcomeText(measured.length - step.measurements, measured.length)}` : "";
      const fired = shotNoise?.noise.filter((n) => n.step === count - 1).map(describeNoise) ?? [];
      const firedText = fired.length ? ` · ${fired.join(", ")}` : "";
      stepLabel.textContent = count === 0 ? `Start · 0 of ${total}` : `${count} of ${total} · ${step.text}${outcome}${firedText}`;
      stepLabel.title = stepLabel.textContent;
      show({
        ok: true,
        message:
          mode === "import"
            ? `Imported a Stim circuit: ${plural(c.numQubits, "qubit")}, ${plural(total, "step")}. Use the slider to step through it.`
            : count === 0
              ? "Circuit start: every qubit in |0>"
              : `Step ${count}: ${step.text}${outcome}${firedText}`,
      });
    }
    stepRunning = false;
  };
  const goToStop = (i: number) => goToStep(stops[Math.max(0, Math.min(stops.length - 1, i))]);
  const stepBy1 = (delta: number) => {
    const i = stopIndex(stepCount);
    // Between stops (after switching to layers), "back" goes to the stop we're on.
    goToStop(delta < 0 && stops[i] < stepCount ? i : i + delta);
  };

  const channelsShow = $<HTMLInputElement>("#circuit-channels-show");
  let budgetFor: { circuit: SteppedCircuit; budget: QubitNoise[] } | null = null;
  /** The circuit's per-qubit error budget, worked out once per circuit. */
  const circuitBudget = (c: SteppedCircuit) => {
    if (budgetFor?.circuit !== c) budgetFor = { circuit: c, budget: noiseBudget(c.numQubits, c.steps) };
    return budgetFor.budget;
  };
  applyChannelHeat = () => view.setHeat(channelsShow.checked && circuit ? channelHeat(circuitBudget(circuit)) : null);
  channelsShow.addEventListener("change", () => refresh());

  const renderChannels = (c: SteppedCircuit) => {
    const block = $("#circuit-channels");
    const budget = circuitBudget(c);
    block.hidden = !budget.some((n) => total(n) > 0);
    if (block.hidden) return;
    $("#circuit-channels-summary").textContent = channelSummary(c.steps);
    $("#circuit-channels-table").replaceChildren(channelTable(budget, (q) => q < session.state.numNodes && refresh([q])));
  };

  renderCircuit = () => {
    $("#circuit-empty").hidden = !!circuit;
    $("#circuit-body").hidden = !circuit;
    if (!circuit) return;
    const c = circuit;
    $<HTMLButtonElement>("#circuit-resume").disabled = !!shown;
    $("#circuit-noise-row").hidden = !c.hasNoise;
    seedInput.value = String(seed);
    const where = shown ? `Showing step ${stepCount} of ${c.steps.length}.` : "Not stepping: the graph was edited or the slider closed.";
    $("#circuit-summary").textContent = `${plural(c.numQubits, "qubit")}, ${plural(c.steps.length, "step")}, ${plural(c.ticks + 1, "layer")}, ${plural(c.numMeasurements, "measurement")}. ${where}`;
    const record = $("#circuit-record");
    if (measured.length) record.replaceChildren(...resultSpans(0, measured.length));
    else record.textContent = "None yet";
    renderNoiseSummary();
    const panelOpen = !$("#panel").hidden && !$('#panel .tab[data-tab="circuit"]').hidden;
    if (!panelOpen) return;
    // A window of steps around the current one, so long circuits stay quick.
    const WINDOW = 250;
    const from = Math.max(0, stepCount - WINDOW);
    const to = Math.min(c.steps.length, stepCount + WINDOW);
    const list = $("#circuit-steps");
    const firedAt = new Map<number, StepNoise[]>();
    for (const n of shotNoise?.noise ?? []) firedAt.set(n.step, [...(firedAt.get(n.step) ?? []), n]);
    let m = c.steps.slice(0, from).reduce((n, s) => n + s.measurements, 0);
    const rows: HTMLElement[] = [];
    for (let i = from; i < to; i++) {
      const s = c.steps[i];
      if (c.before[i]) {
        const note = document.createElement("div");
        note.className = "note";
        note.textContent = c.before[i];
        rows.push(note);
      }
      const row = document.createElement("div");
      row.className = `step ${i + 1 < stepCount ? "done" : i + 1 === stepCount ? "current" : "todo"}`;
      row.setAttribute("role", "button");
      row.tabIndex = -1;
      const num = row.appendChild(document.createElement("span"));
      num.className = "num";
      num.textContent = String(i + 1);
      row.append(s.text);
      if (s.noise) row.append(" ", channelChips(s.noise, s.qubits));
      if (s.measurements && m + s.measurements <= measured.length && shown) {
        const out = row.appendChild(document.createElement("span"));
        out.className = "outcome";
        out.append(" → ", ...resultSpans(m, m + s.measurements));
      }
      const fired = shown && i < stepCount ? (firedAt.get(i) ?? []) : [];
      if (fired.length) {
        const note = row.appendChild(document.createElement("span"));
        note.className = fired.some((n) => n.gate === "HERALDED_ERASE") ? "fired lost" : "fired";
        note.textContent = ` · ${fired.map(describeNoise).join(", ")}`;
      }
      m += s.measurements;
      row.title = `Show the state after step ${i + 1}`;
      row.addEventListener("click", () => goToStep(i + 1));
      rows.push(row);
    }
    if (to === c.steps.length && c.before[to]) {
      const note = document.createElement("div");
      note.className = "note";
      note.textContent = c.before[to];
      rows.push(note);
    }
    list.replaceChildren(...rows);
    renderChannels(c);
    list.querySelector(".current")?.scrollIntoView({ block: "nearest" });
  };

  /** Read a circuit and replace the graph with its qubits, at the start. */
  const importStim = async (text: string) => {
    let c: SteppedCircuit;
    try {
      c = await session.parseCircuit(text, noiseBox.checked);
    } catch (e) {
      return show({ ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` });
    }
    stopPlaying();
    circuit = c;
    circuitSource = text;
    shown = false;
    const d = $<HTMLDialogElement>("#dialog-stim");
    if (d.open) d.close();
    computeStops();
    goToStep(0, "import");
  };

  const tabOpen = (name: string) => !$("#panel").hidden && !$(`#panel .tab[data-tab="${name}"]`).hidden;
  if (LOSS_DECODING) {
    lossTab = setupLossTab({
      session: () => session,
      run: (r) => run(r),
      show,
      tabOpen,
      circuitLost: () => (shown && shotNoise?.lost.length ? shotNoise.lost : null),
      redraw: () => {
        codeTabs?.applyMarks();
        view.render(view.selectedQubits);
      },
      anchor: (q) => view.nodeAnchor(q),
      onViewChange: (f) => view.onViewChange(f),
    });
  }
  codeTabs = setupCodeTabs({
    lossMarks: () => lossTab?.marks() ?? null,
    session: () => session,
    view,
    run: (r) => run(r),
    show,
    tabOpen,
    openCircuit: importStim,
    openPanel,
  });

  splitView = setupSplitView({ session: () => session, view, show });

  /** Re-split the circuit (noise on or off) and show the same step again. */
  const rebuild = async () => {
    if (!circuit) return;
    try {
      circuit = await session.parseCircuit(circuitSource, noiseBox.checked);
    } catch (e) {
      return show({ ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` });
    }
    computeStops();
    if (shown) goToStep(stepCount);
    else renderCircuit();
  };

  function openStim(text?: string) {
    if (text !== undefined) stimInput.value = text;
    else if (!stimInput.value && circuitSource) stimInput.value = circuitSource;
    openDialog("stim");
    stimInput.focus();
  }

  const stimExample = $<HTMLSelectElement>("#stim-example");
  for (const name of Object.keys(STIM_EXAMPLES)) stimExample.add(new Option(name, name));
  stimExample.addEventListener("change", () => {
    if (stimExample.value) stimInput.value = STIM_EXAMPLES[stimExample.value];
    stimExample.value = "";
  });
  $("#stim-load").addEventListener("click", () => {
    seed = randomSeed();
    void importStim(stimInput.value);
  });
  $<HTMLInputElement>("#stim-file").addEventListener("change", async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = "";
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) return show({ ok: false, message: "Error: file is larger than 20 MB" });
    stimInput.value = await f.text();
  });

  slider.addEventListener("input", () => goToStop(Number(slider.value)));
  $("#step-first").addEventListener("click", () => goToStep(0));
  $("#step-prev").addEventListener("click", () => stepBy1(-1));
  $("#step-next").addEventListener("click", () => stepBy1(1));
  $("#step-last").addEventListener("click", () => circuit && goToStep(circuit.steps.length));
  const togglePlay = () => {
    if (!circuit) return;
    if (playTimer !== undefined) return stopPlaying();
    if (stepCount >= circuit.steps.length) goToStep(0);
    setPlayIcon("pause");
    playTimer = setInterval(() => {
      if (!circuit || !shown || stepCount >= circuit.steps.length) return stopPlaying();
      stepBy1(1);
    }, 500);
  };
  $("#step-play").addEventListener("click", togglePlay);
  $("#step-close").addEventListener("click", () => leaveStepper("Stopped stepping. The graph stays at this step; you can edit it now."));
  $("#circuit-resume").addEventListener("click", () => goToStep(stepCount));
  $("#circuit-edit").addEventListener("click", () => openStim(circuitSource));
  stepBy.addEventListener("change", () => {
    computeStops();
    if (shown) goToStop(stopIndex(stepCount));
    else renderCircuit();
  });
  noiseBox.addEventListener("change", () => void rebuild());
  const setSeed = (value: number) => {
    seed = value;
    if (shown) goToStep(stepCount);
    else renderCircuit();
  };
  seedInput.addEventListener("change", () => {
    const v = Math.floor(Number(seedInput.value));
    if (Number.isFinite(v) && v >= 0) setSeed(v);
    else seedInput.value = String(seed);
  });
  $("#circuit-reseed").addEventListener("click", () => setSeed(randomSeed()));
  /** Keys for the stepper; true if handled. */
  const stepperKey = (key: string) => {
    if (!shown || !circuit) return false;
    if (key === "[") stepBy1(-1);
    else if (key === "]") stepBy1(1);
    else if (key === "home") goToStep(0);
    else if (key === "end") goToStep(circuit.steps.length);
    else if (key === " ") togglePlay();
    else return false;
    return true;
  };

  // ------------------------------------------------------------ menu bar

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
      { label: "New", hint: "Clear the graph (you can undo this)", run: resetGraph },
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
        items: Object.entries(EXAMPLES).map(([name, script]) => ({ label: name, run: () => loadExample(script) })),
      },
      { kind: "separator" },
      {
        kind: "submenu",
        label: "Export as",
        items: [
          { label: "JSON (positions, styles, groups)…", run: exporters.json },
          { label: "Script (.txt)…", run: exporters.txt },
          { label: "SVG image…", run: exporters.svg },
          { label: "PNG image…", run: exporters.png },
          { label: "State table (.csv)…", run: exporters.csv },
          { label: "Python snippet (.py)…", hint: "A script that builds this state with the graphsim Python package", run: exporters.py },
          { kind: "separator" },
          { label: "PyZX graph (.zxg)…", hint: "The state as a ZX diagram for PyZX or ZXLive: pyzx.Graph.from_json(open(path).read())", run: exporters.pyzx },
          { label: "TikZ ZX diagram (.tex)…", hint: "The state as a ZX diagram in TikZ, for papers or TikZiT", run: exporters.tikz },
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
        { label: "Copy qubits", shortcut: `${mod}C`, disabled: !sel, run: copyQubits },
        { label: "Paste qubits", shortcut: `${mod}V`, disabled: !clipboard.length, run: pasteQubits },
        { label: "Duplicate qubits", hint: "Copy and paste the selection in one step", disabled: !sel, run: () => apply({ kind: "duplicate" }) },
        { label: "Delete qubits", shortcut: "Del", disabled: !sel, run: () => apply({ kind: "removeNodes" }) },
        { kind: "separator" },
        ...groupMenu(view.selectedQubits),
        { kind: "separator" },
        { label: "Select all", shortcut: `${mod}A`, run: () => view.selectAll() },
        { label: "Select none", shortcut: "Esc", run: () => view.clearSelection() },
      ];
    },
    view: () => {
      /** A side-panel tab: ticked while it shows; choosing it again closes the panel. A closed tab reopens. */
      const tab = (label: string, name: string): MenuItem => {
        const showing = panelPrefs.open && panelPrefs.tab === name;
        return { label, checked: showing, run: () => (showing ? closePanel() : openPanel(name)) };
      };
      return [
        { label: "Side panel", checked: panelPrefs.open, shortcut: `${mod}⇧P`, run: togglePanel },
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
          run: () => void splitView?.toggle(),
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
        { kind: "submenu", label: "Fusion (result from the toolbar)", disabled: nq < 2, items: fusionItems() },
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

  // ------------------------------------------------------------ keyboard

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

    if (mod && e.shiftKey && key === "p") return handled(), togglePanel();
    if (mod && key === "z" && !e.shiftKey) return handled(), undo();
    if (mod && (key === "y" || (key === "z" && e.shiftKey))) return handled(), redo();
    if (mod && key === "c") return handled(), copyQubits();
    if (mod && key === "v") return handled(), pasteQubits();
    if (mod && key === "a") return handled(), view.selectAll();
    if (mod && key === "g") return handled(), e.shiftKey ? ungroupSelection() : groupSelection();
    if (mod || e.altKey) return;
    if (stepperKey(key)) return handled();

    if (key === "escape") return handled(), view.clearSelection();
    if (key === "backspace" || key === "delete") return handled(), apply({ kind: "removeNodes" });
    if (key === "n") return handled(), apply({ kind: "addNode" });
    if (key === "e") return handled(), apply({ kind: "edges", action: e.shiftKey ? "remove" : "toggle" });
    if (key === "h" && !e.shiftKey) return handled(), apply({ kind: "single", gate: "H" });
    if (key === "g") return handled(), e.shiftKey ? ungroupSelection() : groupSelection();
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

  // ------------------------------------------------------------ start

  // Share links: #graph=<compressed drawing> (see shareLink.ts). Also handled
  // when the hash changes on an open page.
  const loadSharedLink = async () => {
    const data = new URLSearchParams(location.hash.slice(1)).get(SHARE_KEY);
    if (!data) return false;
    let r: Result;
    try {
      r = await session.loadJSON(await decodeShareData(data), [], "Loaded link");
    } catch (e) {
      r = { ok: false, message: `Error: could not read the link (${e instanceof Error ? e.message : String(e)})` };
    }
    show(r);
    if (!r.ok) return false;
    refresh([]);
    view.fit();
    return true;
  };
  window.addEventListener("hashchange", () => void loadSharedLink());
  const loaded = await loadSharedLink();
  if (!loaded) {
    // Start with an empty graph.
    refresh([]);
    show({ ok: true, message: "Ready. Press N to add a qubit, or load an example." });
  }
  // From here on the address bar follows the drawing. An unreadable link is
  // left in place until the first change, so it can still be copied.
  shareReady = true;
  if (loaded) scheduleShareLink();
}

void main();
