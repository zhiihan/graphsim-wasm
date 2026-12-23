// The Splits tab: the split decomposition of the graph as drawn, and its
// splits. Picking a split marks the cut on the graph; picking a qubit or a
// box selects its qubits there.

import { SPLIT_LIMIT, type SplitDecomposition } from "../core/splitDecomposition";
import type { GraphView } from "./graphView";
import type { RemoteSession } from "./remoteSession";
import { cutColor, splitLayout, splitSvg, splitText } from "./splitLayout";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

/** The list shows at most this many splits. */
const LIST_LIMIT = 100;

export interface SplitTabDeps {
  session: () => RemoteSession;
  view: GraphView;
  tabOpen: (name: string) => boolean;
  openDialog: (id: string) => void;
}

export interface SplitTab {
  /** Call before every redraw of the graph: sets the marked cut, and refreshes the tab if it is open. */
  render(): void;
  /** Qubits were moved: draw the boxes the way the graph looks now. */
  moved(): void;
}

export function setupSplitTab(d: SplitTabDeps): SplitTab {
  const { view, session } = d;
  let shown: SplitDecomposition | null = null;
  let active: number | null = null;
  /** Bumped by each request, so a slow answer for an old graph is dropped. */
  let seq = 0;
  const dialog = $<HTMLDialogElement>("#dialog-split");

  const mark = () => view.setCut(active !== null && shown ? { side: new Set(shown.splits[active]), color: cutColor(active) } : null);

  const draw = () => {
    const [small, large] = [$("#split-drawing"), $("#split-large")];
    if (!shown || !shown.nodes.length) {
      small.replaceChildren();
      large.replaceChildren();
      return;
    }
    const svg = (box: HTMLElement) => splitSvg(shown!, splitLayout(shown!, session().positions, Math.max(box.clientWidth, 280)), active);
    small.innerHTML = svg(small);
    if (dialog.open) large.innerHTML = svg(large);
  };

  const renderList = () => {
    const splits = shown?.splits ?? [];
    $("#split-list-wrap").hidden = !splits.length;
    $("#split-list").replaceChildren(
      ...splits.slice(0, LIST_LIMIT).map((_, k) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "split-row";
        b.dataset.split = String(k);
        b.setAttribute("aria-pressed", String(k === active));
        const chip = document.createElement("span");
        chip.className = "split-chip";
        chip.style.background = cutColor(k);
        b.append(chip, splitText(shown!, k));
        return b;
      }),
    );
    // Only the splits no other split crosses are cut, so say where the others are.
    const inside = shown?.nodes.some((n) => (n.kind === "star" || n.kind === "clique") && n.vertices.length >= 4);
    const note = $("#split-note");
    note.hidden = !inside;
    note.textContent = `${splits.length ? "A" : "There is no cut to make, but a"} star or clique with 4 or more vertices can be split in more ways: any two groups of at least 2 of its vertices. Those cuts cross each other, so it stays whole.`;
  };

  const summary = (s: SplitDecomposition): string => {
    if (!s.numQubits) return "The graph has no qubits.";
    const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
    if (s.prime) return "This graph is prime: it has no split.";
    const size = `${plural(s.nodes.length, "node")}, ${plural(s.markerPairs.length, "marker pair")}.`;
    return s.distanceHereditary ? `${size} No node is prime, so the graph is distance-hereditary.` : size;
  };

  const showMessage = (text: string) => {
    shown = null;
    active = null;
    $("#split-summary").textContent = text;
    $<HTMLButtonElement>("#split-enlarge").disabled = true;
    draw();
    renderList();
  };

  /** Mark split k on the graph, or unmark it if it is marked. */
  const pick = (k: number | null) => {
    active = k === active ? null : k;
    mark();
    draw();
    renderList();
    view.render(view.selectedQubits);
  };

  const update = async () => {
    const mine = ++seq;
    const n = session().state.numNodes;
    const key = active !== null && shown ? shown.splits[active].join() : null;
    if (n > SPLIT_LIMIT) showMessage(`Graphs over ${SPLIT_LIMIT} qubits are not decomposed here.`);
    else {
      let next: SplitDecomposition;
      try {
        next = await session().splitDecomposition();
      } catch (e) {
        if (mine === seq) showMessage(`Error: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
      if (mine !== seq || !d.tabOpen("splits")) return;
      shown = next;
      // Keep the marked split through an edit that leaves it one.
      const kept = key === null ? -1 : next.splits.findIndex((s) => s.join() === key);
      active = kept < 0 ? null : kept;
      $("#split-summary").textContent = summary(next);
      $<HTMLButtonElement>("#split-enlarge").disabled = !next.nodes.length;
      draw();
      renderList();
    }
    if (key !== null) {
      mark();
      view.render(view.selectedQubits);
    }
  };

  const clicked = (e: Event) => {
    const el = (e.target as Element).closest<HTMLElement | SVGElement>("[data-split], [data-qubit], [data-node]");
    if (!el || !shown) return;
    if (el.dataset.split !== undefined) return pick(Number(el.dataset.split));
    const qubits = el.dataset.qubit !== undefined ? [Number(el.dataset.qubit)] : shown.nodes[Number(el.dataset.node)].vertices.filter((v) => v < shown!.numQubits);
    view.render(qubits);
  };
  for (const id of ["#split-drawing", "#split-large", "#split-list"]) $(id).addEventListener("click", clicked);
  $("#split-enlarge").addEventListener("click", () => {
    d.openDialog("split");
    draw();
  });
  // The drawing is laid out for the panel's width.
  let width = 0;
  new ResizeObserver(([entry]) => {
    const w = Math.round(entry.contentRect.width);
    if (w && w !== width && shown) draw();
    width = w;
  }).observe($("#split-drawing"));

  return {
    render() {
      view.forceIndex = d.tabOpen("splits");
      if (view.forceIndex) {
        mark();
        void update();
      } else {
        seq++;
        active = null;
        view.setCut(null);
      }
    },
    moved() {
      if (shown && d.tabOpen("splits")) draw();
    },
  };
}
