// The Loss tab: loss-tolerant measurement of the code's logical qubit with
// GraphSim's LossDecoder (method "register"). Three parts: a Monte Carlo
// analysis with its plot, a decoding stepped through on the graph, and the
// decoder's decision tree, opened node by node.

import type { Result } from "./sessionData";
import type { RemoteSession } from "./remoteSession";
import type { PauliMark } from "./graphView";
import type { LossRunView } from "./session";
import { support } from "../core/graphCode";
import type { LossAnalysis, LossBasis, LossDecoding } from "../core/lossDecoding";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

/** Expand all opens the whole tree only for codes this small (up to 2^n leaves). */
export const TREE_EXPAND_LIMIT = 10;

export interface LossMarks {
  paulis: Map<number, PauliMark>;
  lost: Set<number>;
}

export interface LossTabDeps {
  session: () => RemoteSession;
  run: (r: Result | Promise<Result>) => Promise<Result>;
  show: (r: Result) => void;
  tabOpen: (name: string) => boolean;
  /** Qubits the circuit shot being shown has lost, or null when no shot is shown. */
  circuitLost: () => number[] | null;
  /** Redraw the graph with the current marks. */
  redraw: () => void;
  /** Where qubit q is drawn, in pixels from the canvas's top left, or null. */
  anchor: (q: number) => { x: number; y: number; r: number } | null;
  /** Call `f` whenever the drawing moves on screen. */
  onViewChange: (f: () => void) => void;
}

export interface LossTab {
  render(): void;
  /** What the graph should mark while the Loss tab is open, or null. */
  marks(): LossMarks | null;
  /** Set (or with empty text, clear) the transmission of some qubits. */
  setTransmission(qubits: number[], text: string): void;
}

/** The code qubits: every vertex but the input, in increasing order (GraphCode.qubits). */
const codeQubits = (n: number, input: number) => Array.from({ length: n }, (_, i) => i).filter((q) => q !== input);

const describeAttempt = (a: { qubit: number; basis: string }) =>
  a.basis === "arbitrary" ? `qubit ${a.qubit} (target)` : `qubit ${a.qubit} in ${a.basis}`;

/** The plot of success probability against transmission, as SVG. */
export function lossPlot(a: LossAnalysis, eta: number): string {
  const W = 300;
  const H = 210;
  const L = 38;
  const R = 10;
  const T = 10;
  const B = 34;
  // Loss (1 − η) across, logical error (1 − success) up.
  const x = (v: number) => L + v * (W - L - R);
  const y = (v: number) => T + (1 - v) * (H - T - B);
  const color = "var(--bs-primary)";
  const grid = [0, 0.25, 0.5, 0.75, 1];
  const parts: string[] = [];
  for (const g of grid) {
    parts.push(`<line x1="${x(0)}" x2="${x(1)}" y1="${y(g)}" y2="${y(g)}" stroke="var(--bs-border-color)" stroke-width="0.5"/>`);
    parts.push(`<text x="${L - 5}" y="${y(g) + 3.5}" text-anchor="end" font-size="10" fill="var(--bs-secondary-color)">${g}</text>`);
    parts.push(`<text x="${x(g)}" y="${H - B + 14}" text-anchor="middle" font-size="10" fill="var(--bs-secondary-color)">${g}</text>`);
  }
  parts.push(`<text x="${(x(0) + x(1)) / 2}" y="${H - 4}" text-anchor="middle" font-size="11" fill="var(--bs-body-color)">loss probability (1 − η)</text>`);
  parts.push(`<text x="11" y="${(y(0) + y(1)) / 2}" text-anchor="middle" font-size="11" fill="var(--bs-body-color)" transform="rotate(-90 11 ${(y(0) + y(1)) / 2})">logical error rate</text>`);
  // A bare qubit fails when it is lost: error = loss.
  parts.push(`<line x1="${x(0)}" y1="${y(0)}" x2="${x(1)}" y2="${y(1)}" stroke="var(--bs-secondary-color)" stroke-dasharray="4 3" stroke-width="1"/>`);
  // Labelled below the line on the right, where a code's curve runs above it.
  parts.push(`<text x="${x(0.97)}" y="${y(0.55)}" text-anchor="end" font-size="10" fill="var(--bs-secondary-color)">bare qubit (error = loss)</text>`);
  if (a.breakEven !== null) {
    const loss = 1 - a.breakEven;
    const bx = x(loss);
    parts.push(`<line x1="${bx}" x2="${bx}" y1="${y(0)}" y2="${y(loss)}" stroke="var(--bs-secondary-color)" stroke-width="1"/>`);
    parts.push(`<text x="${bx + 4}" y="${y(0) - 6}" font-size="10" fill="var(--bs-body-color)">break-even</text>`);
  }
  const pts = a.curve.map((p) => {
    const rate = 1 - p.successes / p.shots;
    return { loss: 1 - p.eta, rate, se: Math.sqrt((rate * (1 - rate)) / p.shots) };
  });
  parts.push(`<polyline fill="none" stroke="${color}" stroke-width="1.5" points="${pts.map((p) => `${x(p.loss).toFixed(1)},${y(p.rate).toFixed(1)}`).join(" ")}"/>`);
  for (const p of pts) {
    const lo = Math.max(0, p.rate - 1.96 * p.se);
    const hi = Math.min(1, p.rate + 1.96 * p.se);
    if (hi - lo > 0.004) parts.push(`<line x1="${x(p.loss)}" x2="${x(p.loss)}" y1="${y(lo)}" y2="${y(hi)}" stroke="${color}" stroke-width="1"/>`);
    parts.push(`<circle cx="${x(p.loss)}" cy="${y(p.rate)}" r="2.2" fill="${color}"/>`);
  }
  const here = 1 - a.here.successes / a.here.shots;
  const hereLoss = +(1 - eta).toFixed(4);
  parts.push(`<circle cx="${x(hereLoss)}" cy="${y(here)}" r="4" fill="none" stroke="var(--bs-body-color)" stroke-width="1.5"><title>loss ${hereLoss}: error ${here.toFixed(3)}</title></circle>`);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Logical error rate against loss probability">${parts.join("")}</svg>`;
}

interface TreeEntry {
  decoding: LossDecoding;
  open: boolean;
}

export function setupLossTab(d: LossTabDeps): LossTab {
  const session = d.session;
  const basisSel = $<HTMLSelectElement>("#loss-basis");
  const etaBox = $<HTMLInputElement>("#loss-eta");
  const etaRange = $<HTMLInputElement>("#loss-eta-range");

  /** Per-qubit transmissions set from the right-click menu, for the current code. */
  const overrides = new Map<number, number>();
  /** The code the overrides and tree belong to: input and qubit count. */
  let codeKey = "";
  let analysis: LossAnalysis | null = null;
  let analysisEta = 0.8;
  /** The decision tree: decodings by outcome path ("" is the root, "TL" there then lost). */
  const tree = new Map<string, TreeEntry>();
  let treeKey = "";
  let treeSeq = 0;

  const basis = () => basisSel.value as LossBasis;
  const eta = () => {
    const v = Number(etaBox.value);
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.8;
  };
  const qubits = () => {
    const s = session();
    if (s.codeInput === null) return [];
    return s.codeQubits ? s.codeQubits.filter((q) => q !== s.codeInput) : codeQubits(s.state.numNodes, s.codeInput);
  };
  /** One transmission per code qubit. */
  const transmission = () => qubits().map((q) => overrides.get(q) ?? eta());
  /** The transmission for decoders: null (the paper's policy) when every qubit has the same. */
  const policyTransmission = () => (overrides.size ? transmission() : null);
  const pathOf = (outcomes: boolean[]) => outcomes.map((o) => (o ? "T" : "L")).join("");
  const outcomesOf = (path: string) => [...path].map((c) => c === "T");

  // ------------------------------------------------------------ settings

  const renderOverrides = () => {
    const el = $("#loss-overrides");
    if (!overrides.size) {
      el.textContent = "Every qubit has this transmission. Right-click qubits to give them their own.";
      return;
    }
    const list = [...overrides].sort((a, b) => a[0] - b[0]).map(([q, t]) => `${q}: ${t}`);
    el.replaceChildren(`Own transmission: ${list.join(", ")}. `);
    const clear = el.appendChild(document.createElement("a"));
    clear.href = "#";
    clear.textContent = "Clear";
    clear.addEventListener("click", (e) => {
      e.preventDefault();
      overrides.clear();
      settingsChanged();
    });
  };

  const settingsChanged = () => {
    analysis = null;
    $("#loss-analysis").hidden = true;
    resetTree();
    renderOverrides();
    if (d.tabOpen("loss")) void renderTree();
  };

  etaBox.addEventListener("change", () => {
    etaBox.value = String(eta());
    etaRange.value = etaBox.value;
    settingsChanged();
  });
  etaRange.addEventListener("input", () => {
    etaBox.value = etaRange.value;
  });
  etaRange.addEventListener("change", () => {
    etaBox.value = etaRange.value;
    settingsChanged();
  });
  basisSel.addEventListener("change", settingsChanged);

  // ------------------------------------------------------------ analysis

  const renderAnalysis = () => {
    if (!analysis) return;
    $("#loss-analysis").hidden = false;
    $("#loss-plot").innerHTML = lossPlot(analysis, analysisEta);
    const a = analysis;
    const p = a.here.successes / a.here.shots;
    const err = 1.96 * Math.sqrt((p * (1 - p)) / a.here.shots);
    const parts = [
      `Logical error rate at ${+(100 * (1 - analysisEta)).toFixed(2)}% loss${overrides.size ? " (with the qubits' own transmissions)" : ""}: ${(1 - p).toFixed(3)} ± ${err.toFixed(3)} (95%, ${a.here.shots.toLocaleString("en-US")} shots).`,
      a.breakEven === null ? "The code never beats a bare qubit on this grid." : `Break-even near ${(100 * (1 - a.breakEven)).toFixed(1)}% loss: below it the code's error rate is lower than a bare qubit's.`,
      a.lossDistance === null
        ? `It survives every pattern of up to ${a.lossDistanceLimit} losses.`
        : `Loss distance ${a.lossDistance}: some ${a.lossDistance} losses make this decoder fail, and fewer never do. This belongs to the decoder, not the code distance.`,
      `Policy: ${a.policy}. Monte Carlo, so the curve is an estimate.`,
    ];
    $("#loss-summary").textContent = parts.join(" ");
  };

  $("#loss-analyze").addEventListener("click", async () => {
    const shots = Number($<HTMLSelectElement>("#loss-shots").value);
    const t = transmission();
    try {
      d.show({ ok: true, message: "Analyzing…" });
      analysis = await session().lossAnalyze(basis(), t, shots, 1);
      analysisEta = eta();
      d.show({ ok: true, message: `Analyzed ${basis()} decoding on ${analysis.n} code qubits` });
      renderAnalysis();
    } catch (e) {
      d.show({ ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` });
    }
  });

  // ------------------------------------------------------------ stepping

  const runOf = (): LossRunView | null => session().lossRun;

  const renderRun = () => {
    const r = runOf();
    const active = !!r && !r.decoding.finished;
    $<HTMLButtonElement>("#loss-there").disabled = !active;
    $<HTMLButtonElement>("#loss-lost").disabled = !active;
    $<HTMLButtonElement>("#loss-random").disabled = !active;
    $<HTMLButtonElement>("#loss-to-end").disabled = !active;
    $<HTMLButtonElement>("#loss-stop").disabled = !r;
    $("#loss-start").textContent = r ? "Restart" : "Start";
    $("#loss-shot-row").hidden = !d.circuitLost()?.length;
    const status = $("#loss-status");
    status.className = "loss-status";
    if (!r) {
      status.textContent = "";
      return;
    }
    const dec = r.decoding;
    const tally = `${dec.measured.length} measured, ${dec.lost.length} lost`;
    if (!dec.finished) {
      status.textContent = `Next: ${describeAttempt(dec.next!)}. So far ${tally}.`;
      return;
    }
    status.classList.add(dec.success ? "success" : "failure");
    if (!dec.success) {
      status.textContent = `Failed after ${dec.lost.length} losses (${dec.lost.join(", ")}): no way to finish the logical ${r.basis === "arbitrary" ? "measurement" : r.basis} is left.`;
      return;
    }
    if (r.basis === "arbitrary") {
      const st = dec.strategy!;
      status.textContent = `Success (${tally}). The logical qubit is teleported to qubit ${st.target} (purple), to measure there in any basis.`;
    } else {
      const v = r.logicalOutcome;
      status.textContent = `Success (${tally}). Logical ${r.basis} = ${v === 0 ? "+1" : "−1"}, read off ${dec.logical_operator} (highlighted).`;
    }
  };

  // The popup over the qubit the decoder asks for next: measure it in a basis,
  // and say whether it is there, lost, or draw it.
  const popup = $("#loss-popup");
  const placePopup = () => {
    const next = runOf()?.decoding;
    const q = next && !next.finished ? next.next : null;
    const at = q ? d.anchor(q.qubit) : null;
    if (!q || !at) {
      popup.hidden = true;
      return;
    }
    const canvas = $("#canvas").getBoundingClientRect();
    const host = popup.offsetParent?.getBoundingClientRect() ?? canvas;
    popup.hidden = false;
    const w = popup.offsetWidth;
    const h = popup.offsetHeight;
    const left = Math.max(4, Math.min(canvas.width - w - 4, at.x - w / 2)) + canvas.left - host.left;
    let top = at.y - at.r - h - 10;
    const below = top < 4; // no room above: below the qubit
    if (below) top = at.y + at.r + 10;
    popup.classList.toggle("below", below);
    popup.style.left = `${left}px`;
    popup.style.top = `${top + canvas.top - host.top}px`;
  };
  const renderPopup = () => {
    const dec = runOf()?.decoding;
    const next = dec && !dec.finished ? dec.next : null;
    if (!next) {
      popup.hidden = true;
      return;
    }
    const text = $("#loss-popup-text");
    if (next.basis === "arbitrary") {
      text.replaceChildren(`Qubit ${next.qubit}: the target. Is it there?`);
    } else {
      const b = document.createElement("span");
      b.className = `pauli-key pauli-${next.basis}`;
      b.textContent = next.basis;
      text.replaceChildren(`Measure qubit ${next.qubit} in `, b, " here");
    }
    placePopup();
  };
  d.onViewChange(placePopup);

  const step = async (there: boolean) => {
    await d.run(session().lossStep(there));
    lossRender();
  };

  /** There or lost for the next attempt: the circuit shot's losses, or a draw at the qubit's transmission. */
  const draw = (q: number) => {
    const lost = $<HTMLInputElement>("#loss-use-shot").checked ? d.circuitLost() : null;
    if (lost) return !lost.includes(q);
    return Math.random() < (overrides.get(q) ?? eta());
  };

  $("#loss-start").addEventListener("click", async () => {
    await d.run(session().lossStart(basis(), policyTransmission()));
    resetTree();
    lossRender();
  });
  $("#loss-stop").addEventListener("click", async () => {
    await d.run(session().lossStop());
    resetTree();
    lossRender();
  });
  const randomStep = () => {
    const next = runOf()?.decoding.next;
    if (next) void step(draw(next.qubit));
  };
  $("#loss-there").addEventListener("click", () => void step(true));
  $("#loss-lost").addEventListener("click", () => void step(false));
  $("#loss-random").addEventListener("click", randomStep);
  $("#loss-popup-there").addEventListener("click", () => void step(true));
  $("#loss-popup-lost").addEventListener("click", () => void step(false));
  $("#loss-popup-random").addEventListener("click", randomStep);
  $("#loss-to-end").addEventListener("click", async () => {
    for (let i = 0; i < 200; i++) {
      const next = runOf()?.decoding.next;
      if (!next) break;
      const r = await d.run(session().lossStep(draw(next.qubit)));
      if (!r.ok) break;
    }
    lossRender();
  });

  // ------------------------------------------------------------ decision tree

  const resetTree = () => {
    tree.clear();
    treeKey = "";
  };

  const fetchNodes = async (paths: string[]) => {
    const need = paths.filter((p) => !tree.has(p));
    if (!need.length) return;
    const decs = await session().lossTree(basis(), policyTransmission(), need.map(outcomesOf));
    need.forEach((p, i) => tree.set(p, { decoding: decs[i], open: false }));
  };

  const renderTree = async () => {
    const s = session();
    const el = $("#loss-tree");
    if (s.codeInput === null) return el.replaceChildren();
    const r = runOf();
    const key = JSON.stringify([codeKey, basis(), policyTransmission(), r ? r.basis : null, r ? r.transmission : null]);
    if (key !== treeKey) {
      tree.clear();
      treeKey = key;
    }
    const seq = ++treeSeq;
    try {
      await fetchNodes([""]);
    } catch (e) {
      el.textContent = e instanceof Error ? e.message : String(e);
      return;
    }
    if (seq !== treeSeq) return;
    tree.get("")!.open = true;
    const current = r ? pathOf(r.outcomes) : null;
    const node = (path: string, branch: string | null): HTMLLIElement => {
      const li = document.createElement("li");
      const entry = tree.get(path);
      const row = li.appendChild(document.createElement("span"));
      row.className = `node${path === current ? " current" : ""}`;
      row.setAttribute("role", "button");
      row.tabIndex = 0;
      const toggle = row.appendChild(document.createElement("span"));
      toggle.className = "toggle";
      if (branch) {
        const b = row.appendChild(document.createElement("span"));
        b.className = "branch";
        b.textContent = `${branch}:`;
      }
      const label = row.appendChild(document.createElement("span"));
      if (!entry) {
        label.textContent = "…";
        return li;
      }
      const dec = entry.decoding;
      if (dec.finished) {
        label.className = dec.success ? "ok" : "fail";
        label.textContent = dec.success ? `✓ ${dec.logical_operator ?? `target ${dec.strategy?.target}`}` : "✗ fails";
      } else {
        toggle.textContent = entry.open ? "▾" : "▸";
        label.textContent = describeAttempt(dec.next!);
      }
      const activate = async (e: Event) => {
        const onToggle = e.target === toggle;
        if (!dec.finished && (onToggle || !runOf())) {
          entry.open = !entry.open;
          if (entry.open) await fetchNodes([path + "T", path + "L"]);
          void renderTree();
        } else if (runOf()) {
          await d.run(session().lossReplay(outcomesOf(path)));
          lossRender();
        }
      };
      row.addEventListener("click", (e) => void activate(e));
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          void activate(e);
        }
      });
      if (!dec.finished && entry.open) {
        const ul = li.appendChild(document.createElement("ul"));
        ul.append(node(path + "T", "there"), node(path + "L", "lost"));
      }
      return li;
    };
    // Open the path of the run in progress.
    if (current) {
      const need: string[] = [];
      for (let i = 0; i < current.length; i++) need.push(current.slice(0, i + 1));
      const sibs = need.flatMap((p) => [p.slice(0, -1) + "T", p.slice(0, -1) + "L"]);
      await fetchNodes(sibs);
      if (seq !== treeSeq) return;
      for (let i = 0; i < current.length; i++) {
        const e = tree.get(current.slice(0, i));
        if (e) e.open = true;
      }
    }
    const ul = document.createElement("ul");
    ul.append(node("", null));
    el.replaceChildren(ul);
  };

  $("#loss-tree-expand").addEventListener("click", async () => {
    if (qubits().length > TREE_EXPAND_LIMIT) {
      d.show({ ok: false, message: `Expand all is for codes of up to ${TREE_EXPAND_LIMIT} qubits; open nodes one at a time` });
      return;
    }
    await fetchNodes([""]);
    let frontier = [""];
    while (frontier.length) {
      const open = frontier.filter((p) => !tree.get(p)!.decoding.finished);
      for (const p of open) tree.get(p)!.open = true;
      frontier = open.flatMap((p) => [p + "T", p + "L"]);
      await fetchNodes(frontier);
    }
    void renderTree();
  });
  $("#loss-tree-collapse").addEventListener("click", () => {
    for (const [p, e] of tree) e.open = p === "";
    void renderTree();
  });

  // ------------------------------------------------------------ marks and render

  const marks = (): LossMarks | null => {
    if (!d.tabOpen("loss")) return null;
    const r = runOf();
    if (!r) return null;
    const paulis = new Map<number, PauliMark>();
    const dec = r.decoding;
    if (dec.finished && dec.success) {
      if (dec.logical_operator) for (const [q, p] of support(dec.logical_operator, r.qubits)) paulis.set(q, p);
      if (dec.strategy) {
        for (const [q, p] of dec.strategy.pattern) paulis.set(q, p as PauliMark);
        paulis.set(dec.strategy.target, "T");
      }
    } else if (dec.next) paulis.set(dec.next.qubit, dec.next.basis === "arbitrary" ? "T" : (dec.next.basis as PauliMark));
    return { paulis, lost: new Set(dec.lost) };
  };

  const lossRender = () => {
    renderRun();
    d.redraw();
    renderPopup();
    if (d.tabOpen("loss")) void renderTree();
  };

  const render = () => {
    const s = session();
    const hasCode = s.codeInput !== null;
    $("#loss-no-code").hidden = hasCode;
    $("#loss-body").hidden = !hasCode;
    const key = `${s.codeInput}/${s.codeQubits?.join(",") ?? "all"}/${s.state.numNodes}`;
    if (key !== codeKey) {
      codeKey = key;
      overrides.clear();
      analysis = null;
      $("#loss-analysis").hidden = true;
      resetTree();
    }
    renderOverrides();
    renderPopup();
    if (!d.tabOpen("loss") || !hasCode) return;
    renderRun();
    renderAnalysis();
    void renderTree();
  };

  const setTransmission = (qs: number[], text: string) => {
    const s = session();
    if (s.codeInput === null) return d.show({ ok: false, message: "Set a code input first (Code tab)" });
    const code = new Set(qubits());
    const targets = qs.filter((q) => code.has(q));
    if (!targets.length) return d.show({ ok: false, message: "Pick code qubits (not the input)" });
    if (!text.trim()) targets.forEach((q) => overrides.delete(q));
    else {
      const v = Number(text);
      if (!(v >= 0 && v <= 1)) return d.show({ ok: false, message: "Transmission must be between 0 and 1" });
      targets.forEach((q) => overrides.set(q, v));
    }
    d.show({ ok: true, message: `Transmission of ${targets.join(", ")}: ${text.trim() || "the tab's η"}` });
    settingsChanged();
  };

  return { render, marks, setTransmission };
}
