import "bootstrap/dist/css/bootstrap.min.css";
import "./icons.css";
import "./style.css";
import type { Operation, Result } from "./app/sessionData";
import { RemoteSession } from "./app/remoteSession";
import { GraphView } from "./app/graphView";
import type { Page } from "./app/page";
import { $, plural, tabOpen } from "./app/util";
import { initTooltips } from "./app/tooltips";
import { ContextMenu } from "./app/contextMenu";
import { setupCircuitTab, type CircuitTab } from "./app/circuitTab";
import { setupClipboard } from "./app/clipboard";
import { setupCodeTabs, type CodeTabs } from "./app/codeTabs";
import { setupColours } from "./app/colours";
import { setupDialogs } from "./app/dialogs";
import { setupFiles } from "./app/files";
import { setupGraphMenu } from "./app/graphMenu";
import { setupGroupsTab, type GroupsTab } from "./app/groupsTab";
import { setupKeyboard } from "./app/keyboard";
import { setupLossTab, type LossTab } from "./app/lossTab";
import { setupMenuBar } from "./app/menuBar";
import { setupNotationTab, type NotationTab } from "./app/notationTab";
import { setupShareSync } from "./app/shareSync";
import { setupSidePanel } from "./app/sidePanel";
import { setupSplitView, type SplitView } from "./app/splitView";
import { setupStateTab } from "./app/stateTab";
import { setupStylesTab, type StylesTab } from "./app/stylesTab";
import { setupToolbar } from "./app/toolbar";
import { LOSS_DECODING } from "./features";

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

  // The parts of the page, filled in below: a redraw can come before they are all there.
  let notation: NotationTab | null = null;
  let styles: StylesTab | null = null;
  let groups: GroupsTab | null = null;
  let circuit: CircuitTab | null = null;
  let codeTabs: CodeTabs | null = null;
  /** Stays null without LOSS_DECODING. */
  let lossTab: LossTab | null = null;
  let splitView: SplitView | null = null;
  const menu = new ContextMenu();

  const refresh = (keep: number[] = view.selectedQubits) => {
    // A stabilizer graph too large to draw: switch to VOP mode rather than
    // computing it again after every edit (it redraws once the worker answers).
    if (view.nodeStyle === "stabilizer" && session.drawingTooLarge) return notation?.switchToVopMode(session.drawingError ?? "");
    menu.close();
    circuit?.check();
    lossTab?.render();
    codeTabs?.render();
    splitView?.render();
    circuit?.applyHeat();
    view.render(keep);
    styles?.render();
    groups?.render();
    $<HTMLButtonElement>("#undo").disabled = !session.canUndo;
    $<HTMLButtonElement>("#redo").disabled = !session.canRedo;
    $<HTMLTextAreaElement>("#log-output").value = session.log.join("\n");
    stateTab.render();
    circuit?.render();
    share.schedule();
  };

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
    styles?.selectionChanged();
    groups?.selectionChanged();
    codeTabs?.selectionChanged();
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
  const copyText = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      show({ ok: true, message: `Copied ${what}` });
    } catch {
      show({ ok: false, message: "Error: the browser did not allow copying" });
    }
  };

  const page: Page = { session, view, show, refresh, run, whenFree, apply, undo, redo, copyText };

  // ------------------------------------------------------------ parts

  const share = setupShareSync(page);
  const stateTab = setupStateTab(page);
  setupToolbar(page);
  /** Fill in the Code, LC and Loss tabs, which are not kept up to date while hidden. */
  const renderCodeTabs = () => {
    if (!codeTabs) return;
    lossTab?.render();
    codeTabs.render();
    view.render(view.selectedQubits);
  };
  const panel = setupSidePanel({
    onToggle: (open) => {
      stateTab.render();
      if (open) renderCodeTabs();
    },
    onSelect: () => {
      stateTab.render();
      circuit?.render();
      renderCodeTabs();
    },
  });
  setupDialogs(page);
  const files = setupFiles(page, { openStim: (text) => circuit?.openDialog(text), stateFormat: stateTab.format });
  notation = setupNotationTab(page);
  await notation.restore();
  styles = setupStylesTab(page, panel.open);
  groups = setupGroupsTab(page);
  setupColours(page);
  const clipboard = setupClipboard(page);
  circuit = setupCircuitTab(page);

  if (LOSS_DECODING) {
    lossTab = setupLossTab({
      session: () => session,
      run,
      show,
      tabOpen,
      circuitLost: () => circuit?.lostQubits() ?? null,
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
    run,
    show,
    tabOpen,
    openCircuit: circuit.load,
    openPanel: panel.open,
  });

  splitView = setupSplitView({ session: () => session, view, show });

  setupGraphMenu(page, { menu, styles, groupMenu: groups.menu, codeTabs, lossTab, openPanel: panel.open });
  setupMenuBar(page, { menu, clipboard, files, groups, panel, splitView, openStim: circuit.openDialog, copyShareLink: share.copyLink });
  setupKeyboard(page, { clipboard, groups, panel, stepperKey: circuit.key });

  await share.start();
}

void main();
