// The Code and LC tabs of the side panel.
//
// Code: the graph as an [[n, 1, d]] code with one input vertex (GraphSim's
// GraphCode), its stabilizers and logical operators, highlighted on the graph
// when clicked. LC: a pinned reference state, and whether the graph is still
// LC-equivalent to it, with the local Cliffords that map one to the other.

import type { Result } from "./sessionData";
import type { RemoteSession } from "./remoteSession";
import type { GraphView, PauliMark } from "./graphView";
import { CLIFFORD_ALIASES, CLIFFORDS } from "../core/clifford";
import { LC_AUTO_LIMIT, support, type CodeInfo, type LcComparison } from "../core/graphCode";
import { textColorOn } from "./palette";
import type { LossMarks } from "./lossTab";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

export interface CodeTabsDeps {
  session: () => RemoteSession;
  view: GraphView;
  /** Show a result in the status bar and redraw if it changed anything. */
  run: (r: Result | Promise<Result>) => Promise<Result>;
  show: (r: Result) => void;
  /** Whether a side-panel tab is showing. */
  tabOpen: (name: string) => boolean;
  /** Load a Stim circuit into the Circuit tab (replaces the graph). */
  openCircuit: (text: string) => Promise<void>;
  openPanel: (tab: string) => void;
  /** Marks from the Loss tab, which win over the Code tab's highlight while it has some. */
  lossMarks: () => LossMarks | null;
}

export interface CodeTabs {
  /** Set the marks the graph draws (call before view.render). */
  applyMarks(): void;
  /**
   * Call before every redraw: sets the code marks the graph draws, and
   * refreshes whichever of the two tabs is open (the Code tab redraws the
   * graph again if the code changed).
   */
  render(): void;
  /** Selection changed: enable or disable the buttons that need one qubit. */
  selectionChanged(): void;
  /** Make `q` the code input (the context menu's Set as code input). */
  setInput(q: number | null): void;
}

export function setupCodeTabs(d: CodeTabsDeps): CodeTabs {
  const { view } = d;
  const session = d.session;

  // ------------------------------------------------------------ Code tab

  let info: CodeInfo | null = null;
  /** The operator highlighted on the graph, as its row's key ("X", "Z", "S3", "min"). */
  let highlighted: { key: string; pauli: string } | null = null;
  /** Bumped by each request, so a slow answer for an old state is dropped. */
  let codeSeq = 0;

  const applyMarks = () => {
    const s = session();
    const loss = d.lossMarks();
    if (loss) return view.setMarks(s.codeInput, loss.paulis, loss.lost);
    const paulis = new Map<number, PauliMark>(highlighted && info ? support(highlighted.pauli, info.qubits) : []);
    // The LC tab marks the vertex of the next local complementation (purple).
    const next = lcNext();
    if (next !== null) paulis.set(next, "T");
    view.setMarks(s.codeInput, paulis);
  };

  const highlight = (key: string | null, pauli?: string) => {
    highlighted = key && pauli && highlighted?.key !== key ? { key, pauli } : null;
    applyMarks();
    view.render(view.selectedQubits);
    renderOps();
  };

  const opRow = (key: string, name: string, pauli: string) => {
    const row = document.createElement("div");
    row.setAttribute("role", "button");
    row.tabIndex = 0;
    row.className = highlighted?.key === key ? "active" : "";
    row.title = `Highlight ${name} on the graph`;
    const label = row.appendChild(document.createElement("span"));
    label.className = "name";
    label.textContent = name;
    row.append(pauli);
    const toggle = () => highlight(key, pauli);
    row.addEventListener("click", toggle);
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggle();
      }
    });
    return row;
  };

  const renderOps = () => {
    $<HTMLButtonElement>("#code-clear-highlight").disabled = !highlighted;
    if (!info) return;
    $("#code-logicals").replaceChildren(
      ...info.logicalX.map((p, i) => opRow(`X${i}`, info!.k > 1 ? `X${i}` : "X̄", p)),
      ...info.logicalZ.map((p, i) => opRow(`Z${i}`, info!.k > 1 ? `Z${i}` : "Z̄", p)),
    );
    $("#code-stabilizers").replaceChildren(...info.stabilizers.map((p, i) => opRow(`S${i}`, `S${i + 1}`, p)));
    $<HTMLButtonElement>("#code-min-weight").disabled = !info.minWeightLogical;
  };

  const renderCode = async () => {
    const s = session();
    const input = s.codeInput;
    $<HTMLButtonElement>("#code-clear-input").disabled = input === null;
    const seq = ++codeSeq;
    const r = input === null ? { info: null } : await s.codeInfo();
    if (seq !== codeSeq) return;
    const changed = JSON.stringify(r.info) !== JSON.stringify(info);
    info = r.info;
    if (changed) highlighted = null;
    const err = $("#code-error");
    err.hidden = !r.error;
    err.textContent = r.error ? `Qubit ${input} can't be the input: ${r.error}` : "";
    $("#code-body").hidden = !info;
    if (info) {
      const d = info.distance === null ? `d > ${info.distanceLimit}` : String(info.distance);
      const weight = info.distance === null ? ` The distance search stops at weight ${info.distanceLimit} for ${info.n} qubits.` : "";
      $("#code-summary").textContent = `[[${info.n}, ${info.k}, ${d}]] code with qubit ${info.input} as its input (double border).${weight}`;
      renderOps();
    }
    if (changed) {
      applyMarks();
      view.render(view.selectedQubits);
    }
  };

  $("#code-set-input").addEventListener("click", () => {
    const sel = view.selectedQubits;
    if (sel.length === 1) setInput(sel[0]);
  });
  $("#code-clear-input").addEventListener("click", () => setInput(null));
  $("#code-clear-highlight").addEventListener("click", () => highlight(null));
  $("#code-min-weight").addEventListener("click", () => {
    if (info?.minWeightLogical) highlight("min", info.minWeightLogical);
  });
  $("#code-encoder").addEventListener("click", async () => {
    try {
      const text = await session().encoderCircuit();
      await d.openCircuit(text);
      d.openPanel("circuit");
    } catch (e) {
      d.show({ ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` });
    }
  });

  const setInput = (q: number | null) => {
    void d.run(session().setCodeInput(q));
  };

  // ------------------------------------------------------------ LC tab

  let lcSeq = 0;
  let comparison: LcComparison | null = null;
  function lcNext(): number | null {
    return d.tabOpen("lc") && comparison?.sequence?.length ? comparison.sequence[0] : null;
  }

  const gatesOf = (name: string) => {
    const c = CLIFFORDS.find((x) => x.name === name);
    return CLIFFORD_ALIASES[name] ?? c?.gates ?? name;
  };

  const renderComparison = () => {
    const s = session();
    const result = $("#lc-result");
    const wrap = $("#lc-ops-wrap");
    result.className = "lc-result";
    wrap.hidden = true;
    if (!s.lcPinned) {
      result.textContent = "No reference pinned.";
      return;
    }
    if (!comparison) {
      result.textContent = "Reference pinned. Press Compare to test this state.";
      return;
    }
    if (!comparison.sameSize) {
      result.classList.add("no");
      result.textContent = "Not comparable: the graph and the reference have different numbers of qubits.";
      return;
    }
    if (!comparison.equivalent) {
      result.classList.add("no");
      result.textContent = "Not LC-equivalent to the reference: no local Clifford on each qubit maps one to the other.";
      return;
    }
    const seq = comparison.sequence ?? [];
    const ops = comparison.remaining ?? comparison.ops!;
    const moved = ops.flatMap((name, q) => (name === "IA" ? [] : [{ q, name }]));
    result.classList.add("yes");
    const same = !seq.length && !moved.length;
    result.textContent = same ? "The same state as the reference." : "LC-equivalent to the reference.";
    wrap.hidden = same;
    if (same) return;
    $("#lc-seq-summary").textContent = seq.length
      ? `${seq.length} local complementation${seq.length === 1 ? "" : "s"} turn this graph into the reference's, keeping the state; the next one's qubit is marked in purple. Then local Cliffords finish the job.`
      : "The graphs already agree: local Cliffords finish the job.";
    $("#lc-seq").replaceChildren(
      ...seq.map((v, i) => {
        const li = document.createElement("li");
        li.textContent = `Local complementation at qubit ${v}`;
        if (i === 0) li.className = "next";
        return li;
      }),
      ...(moved.length
        ? [Object.assign(document.createElement("li"), { textContent: `Local Cliffords on ${moved.length} qubit${moved.length === 1 ? "" : "s"} (below)` })]
        : []),
    );
    $("#lc-ops-summary").textContent = moved.length
      ? `After the local complementations, ${moved.length} of ${ops.length} qubits need a local Clifford; the others need none.`
      : "After the local complementations, no local Clifford is needed.";
    $("#lc-ops").hidden = !moved.length;
    const colors = view.colors.vop as Record<string, string>;
    $("#lc-ops tbody").replaceChildren(
      ...moved.map(({ q, name }) => {
        const tr = document.createElement("tr");
        const cells = [String(q), "", gatesOf(name)];
        cells.forEach((text, i) => {
          const td = tr.appendChild(document.createElement("td"));
          if (i === 1) {
            const chip = td.appendChild(document.createElement("span"));
            chip.className = "vop-chip";
            chip.textContent = name;
            const fill = colors[name];
            if (fill) {
              chip.style.background = fill;
              chip.style.color = textColorOn(fill);
            }
          } else td.textContent = text;
        });
        return tr;
      }),
    );
  };

  const compare = async () => {
    const s = session();
    const seq = ++lcSeq;
    let c: LcComparison | null = null;
    try {
      c = s.lcPinned ? await s.lcCompare() : null;
    } catch (e) {
      d.show({ ok: false, message: `Error: ${e instanceof Error ? e.message : String(e)}` });
    }
    if (seq !== lcSeq) return;
    const before = lcNext();
    comparison = c;
    renderComparison();
    // Redraw only when the marked qubit changes.
    if (lcNext() !== before) {
      applyMarks();
      view.render(view.selectedQubits);
    }
  };

  const renderLc = () => {
    const s = session();
    $<HTMLButtonElement>("#lc-clear").disabled = !s.lcPinned;
    const auto = s.state.numNodes <= LC_AUTO_LIMIT;
    $("#lc-compare").hidden = !s.lcPinned || auto;
    if (s.lcPinned && auto) void compare();
    else {
      comparison = null;
      renderComparison();
    }
  };

  $("#lc-pin").addEventListener("click", async () => {
    await d.run(session().pinReference());
    renderLc();
  });
  $("#lc-clear").addEventListener("click", async () => {
    await d.run(session().clearReference());
    renderLc();
  });
  $("#lc-compare").addEventListener("click", () => void compare());
  $("#lc-apply").addEventListener("click", () => void d.run(session().applyLcOperation()));
  $("#lc-step").addEventListener("click", () => void d.run(session().applyLcOperation(true)));

  // ------------------------------------------------------------ both

  const selectionChanged = () => {
    $<HTMLButtonElement>("#code-set-input").disabled = view.selectedQubits.length !== 1;
  };

  return {
    applyMarks,
    render() {
      // The input ring shows in every tab; a highlighted operator only while the Code tab is open.
      if (!d.tabOpen("code") && highlighted) {
        highlighted = null;
        renderOps();
      }
      applyMarks();
      if (d.tabOpen("code")) void renderCode();
      if (d.tabOpen("lc")) renderLc();
      selectionChanged();
    },
    selectionChanged,
    setInput,
  };
}
