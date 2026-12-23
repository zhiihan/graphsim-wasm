// The split view (View > Split decomposition): the graph's split
// decomposition, drawn on the canvas instead of the graph. Clicking a marker
// or a dashed line marks the two sides of its split.

import { SPLIT_LIMIT, type SplitDecomposition } from "../core/splitDecomposition";
import type { GraphView } from "./graphView";
import type { RemoteSession } from "./remoteSession";
import type { Result } from "./sessionData";
import { cutColor, splitText } from "./splitLayout";

export interface SplitViewDeps {
  session: () => RemoteSession;
  view: GraphView;
  /** Show a message in the status bar. */
  show: (r: Result) => void;
}

export interface SplitView {
  /** Call before every redraw of the graph: marks the picked split. */
  render(): void;
  /** Draw the decomposition, or the graph again. */
  toggle(): Promise<void>;
}

export function setupSplitView({ session, view, show }: SplitViewDeps): SplitView {
  /** The picked split, by its smaller side, so that it stays picked through edits that keep it. */
  let picked: string | null = null;

  const render = () => {
    const s = (view.splitView && session().split) || null;
    const k = s && picked !== null ? s.splits.findIndex((x) => x.join() === picked) : -1;
    if (k < 0) picked = null;
    view.activeSplit = k < 0 ? null : k;
    view.setCut(s && k >= 0 ? { side: new Set(s.splits[k]), color: cutColor(k) } : null);
    // The boxes' captions refer to qubits by number.
    view.forceIndex = !!s;
  };
  const redraw = () => {
    render();
    view.render(view.selectedQubits);
  };

  view.onSplitClick = (k) => {
    const s = session().split;
    if (!s) return;
    const key = s.splits[k].join();
    picked = key === picked ? null : key;
    redraw();
    if (picked !== null) show({ ok: true, message: `Split ${splitText(s, k)}` });
  };

  return {
    render,
    async toggle() {
      const on = !view.splitView;
      if (on && session().state.numNodes > SPLIT_LIMIT)
        return show({ ok: false, message: `Error: the split decomposition is drawn for up to ${SPLIT_LIMIT} qubits` });
      // Have the decomposition first, so the canvas changes once.
      await session().setSplitShown(on);
      view.setSplitView(on);
      redraw();
      view.fit();
      const s = session().split;
      show({ ok: true, message: on && s ? summary(s) : "Showing the graph" });
    },
  };
}

export function summary(s: SplitDecomposition): string {
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (s.prime) return "Split decomposition: the graph is prime, it has no split";
  const size = `Split decomposition: ${plural(s.nodes.length, "node")}, ${plural(s.markerPairs.length, "marker pair")}`;
  return s.distanceHereditary && s.numQubits ? `${size}, distance-hereditary` : size;
}
