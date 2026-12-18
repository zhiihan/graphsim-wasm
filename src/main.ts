import "./style.css";
import { initGraphSim } from "./core/graphsim";
import { ClusterState, type Basis, type Force, type FusionForce, type FusionMode, type FusionType } from "./core/clusterState";
import { Session, type Operation, type Result } from "./app/session";
import { CLIFFORD_ALIASES, CLIFFORDS } from "./core/clifford";
import { DECORATIONS } from "./core/stabilizerGraph";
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

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

const EXAMPLES: Record<string, string> = {
  "Line (5)": "ADD_NODE 0 1 2 3 4\nCZ 0 1 1 2 2 3 3 4",
  "Ring (6)": "ADD_NODE 0 1 2 3 4 5\nCZ 0 1 1 2 2 3 3 4 4 5 5 0",
  "GHZ star (5)": "ADD_NODE 0 1 2 3 4\nCZ 0 1 0 2 0 3 0 4",
  "Square lattice 3×3": "ADD_NODE 0 1 2 3 4 5 6 7 8\nCZ 0 1 1 2 3 4 4 5 6 7 7 8\nCZ 0 3 3 6 1 4 4 7 2 5 5 8",
  "Fusion of two lines": "ADD_NODE 0 1 2 3 4 5\nCZ 0 1 1 2 3 4 4 5\nFUSION_GATE[XXZZ] 2 3",
};

/** Toolbar button → operation. Measurement and fusion settings are read at click time. */
function operationFor(id: string): Operation | null {
  const force = Number($<HTMLSelectElement>("#measure-force").value) as Force;
  const fusionMode = $<HTMLSelectElement>("#fusion-mode").value as FusionMode;
  const fusionForce = Number($<HTMLSelectElement>("#fusion-force").value) as FusionForce;
  if (/^M[XYZ]$/.test(id)) return { kind: "measure", basis: id[1] as Basis, force };
  if (id.startsWith("F-")) return { kind: "fusion", type: id.slice(2) as FusionType, mode: fusionMode, force: fusionForce };
  if (["X", "Y", "Z", "H", "S", "S_DAG", "LC", "LCR"].includes(id))
    return { kind: "single", gate: id as "X" };
  if (id === "CX" || id === "CZ") return { kind: "pair", gate: id };
  if (id === "add-node") return { kind: "addNode" };
  if (id === "remove-node") return { kind: "removeNodes" };
  if (id === "duplicate") return { kind: "duplicate" };
  if (id === "add-edge") return { kind: "edges", action: "add" };
  if (id === "remove-edge") return { kind: "edges", action: "remove" };
  if (id === "toggle-edge") return { kind: "edges", action: "toggle" };
  return null;
}

async function main() {
  const status = $<HTMLOutputElement>("#status");
  const show = (r: Result) => {
    status.textContent = r.message;
    status.title = r.message;
    status.className = `status ${r.ok ? "ok" : "error"}`;
  };

  try {
    await initGraphSim();
  } catch (e) {
    show({ ok: false, message: `Error: could not load the simulator (${e})` });
    return;
  }

  let session = new Session();
  const view = new GraphView($("#canvas"), () => session);
  let clipboard: number[] = [];

  // Keep the canvas below the toolbar, whatever height the toolbar wraps to.
  new ResizeObserver(([entry]) => {
    document.documentElement.style.setProperty("--toolbar-h", `${Math.ceil(entry.contentRect.height + 12)}px`);
  }).observe($(".toolbar"));

  // ------------------------------------------------------------ refresh UI

  const menu = new ContextMenu();
  // Filled in with the Custom drawing controls below.
  let renderStyles = () => {};

  const refresh = (keep: number[] = view.selectedQubits) => {
    menu.close();
    view.render(keep);
    renderStyles();
    $<HTMLButtonElement>("#undo").disabled = !session.canUndo;
    $<HTMLButtonElement>("#redo").disabled = !session.canRedo;
    $<HTMLTextAreaElement>("#log-output").value = session.log.join("\n");
    renderStateTable();
  };

  view.onSelectionChange = () => {
    const q = view.selectedQubits;
    const e = view.selectedEdges.length;
    const parts = [];
    if (q.length) parts.push(`Selected: ${q.join(", ")}`);
    if (e) parts.push(`${e} edge${e > 1 ? "s" : ""}`);
    if (!parts.length) parts.push(`${session.state.numNodes} qubits · click to select, Ctrl/⌘-click to add`);
    if (view.rewrites === null) parts.push("could not draw the stabilizer graph, showing VOPs");
    else if (view.rewrites.length)
      parts.push(`drawn after ${view.rewrites.length} local complementation${view.rewrites.length > 1 ? "s" : ""}`);
    $("#selection").textContent = parts.join(" · ");
    updateQubitControls();
  };
  let updateQubitControls = () => {};

  const renderStateTable = () => {
    const panelOpen = !$("#panel").hidden && !$('.tab[data-tab="state"]').hidden;
    if (!panelOpen) return;
    const s = session.state;
    const n = s.numNodes;
    const limit = 300;
    $("#state-summary").textContent = `${n} qubit${n === 1 ? "" : "s"}, ${s.edges().length} edges.${n > limit ? ` Showing the first ${limit}.` : ""}`;
    const vops = s.vertexOperators;
    const adj = s.adjacencyList;
    const stabs = n <= limit ? s.stabilizers : [];
    const body = $("#state-table tbody");
    body.replaceChildren(
      ...vops.slice(0, limit).map((vop, i) => {
        const tr = document.createElement("tr");
        for (const text of [String(i), vop, adj[i].join(", "), stabs[i] ?? ""]) {
          const td = document.createElement("td");
          td.textContent = text;
          tr.append(td);
        }
        return tr;
      }),
    );
  };

  const run = (r: Result, keep?: number[]) => {
    show(r);
    if (r.ok) refresh(keep);
  };

  const apply = (op: Operation) => {
    const sel = view.selectedQubits;
    const r = session.apply(op, sel, view.selectedEdges);
    // Keep the selection unless qubits were removed (indices shift).
    run(r, op.kind === "removeNodes" ? [] : sel);
  };

  // ------------------------------------------------------------ toolbar

  document.querySelectorAll<HTMLButtonElement>("[data-op]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const op = operationFor(btn.dataset.op!);
      if (op) apply(op);
    });
  });

  $("#undo").addEventListener("click", () => run(session.undo()));
  $("#redo").addEventListener("click", () => run(session.redo()));

  // ------------------------------------------------------------ side panel

  const panel = $("#panel");
  const openPanel = (tab?: string) => {
    panel.hidden = false;
    $("#open-panel").setAttribute("aria-expanded", "true");
    if (tab) selectTab(tab);
    renderStateTable();
  };
  const closePanel = () => {
    panel.hidden = true;
    $("#open-panel").setAttribute("aria-expanded", "false");
  };
  const selectTab = (name: string) => {
    panel.querySelectorAll<HTMLButtonElement>("[role=tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
    panel.querySelectorAll<HTMLElement>(".tab").forEach((t) => (t.hidden = t.dataset.tab !== name));
    renderStateTable();
  };
  $("#open-panel").addEventListener("click", () => (panel.hidden ? openPanel() : closePanel()));
  $("#close-panel").addEventListener("click", closePanel);
  panel.querySelectorAll<HTMLButtonElement>("[role=tab]").forEach((b) => b.addEventListener("click", () => selectTab(b.dataset.tab!)));

  // Load
  const loadText = (text: string, layout = true) => {
    const r = session.loadText(text);
    show(r);
    if (!r.ok) return false;
    refresh([]);
    const hasPositions = text.trim().startsWith("{") || text.trim().startsWith("[");
    if (layout && !hasPositions && session.state.numNodes > 0) {
      const name = session.state.numNodes > 300 ? "grid" : "cose";
      void view.runLayout(name).then(() => view.fit());
    } else view.fit();
    return true;
  };

  $("#load-button").addEventListener("click", () => loadText($<HTMLTextAreaElement>("#load-input").value));
  $("#reset-button").addEventListener("click", () => {
    if (session.state.numNodes > 0 && !confirm("Clear the graph? You can undo this.")) return;
    run(session.reset(), []);
  });

  const examples = $("#examples");
  for (const [name, script] of Object.entries(EXAMPLES)) {
    const b = document.createElement("button");
    b.textContent = name;
    b.addEventListener("click", () => {
      $<HTMLTextAreaElement>("#load-input").value = script;
      loadText(script);
    });
    examples.append(b);
  }

  const readFile = async (file: File) => {
    if (file.size > 20 * 1024 * 1024) return show({ ok: false, message: "Error: file is larger than 20 MB" });
    loadText(await file.text());
  };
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
  $("#copy-log").addEventListener("click", () => void copyText(session.log.join("\n"), "the move log"));
  $("#log-to-input").addEventListener("click", () => {
    $<HTMLTextAreaElement>("#load-input").value = session.log.join("\n");
    selectTab("load");
  });
  $("#copy-link").addEventListener("click", () => {
    const url = new URL(location.href);
    url.hash = `script=${encodeURIComponent(session.log.join("\n"))}`;
    void copyText(url.toString(), "a link that rebuilds this graph");
  });

  // View
  $<HTMLSelectElement>("#label-mode").addEventListener("change", (e) => {
    view.labelMode = (e.target as HTMLSelectElement).value as LabelMode;
    view.relabel();
  });
  const NODE_STYLE_KEY = "graphsim-wasm.nodeStyle";
  const nodeStyle = $<HTMLSelectElement>("#node-style");
  const setNodeStyle = (style: NodeStyle) => {
    view.nodeStyle = style;
    nodeStyle.value = style;
    $("#node-style-hint").hidden = style !== "stabilizer";
    $("#vop-style-hint").hidden = style !== "vop";
    // The Styles tab only applies to the Custom drawing.
    const custom = style === "custom";
    $("#styles-tab").hidden = !custom;
    $("#custom-hint").hidden = !custom;
    if (!custom && !$('.tab[data-tab="styles"]').hidden) selectTab("view");
    // The stabilizer graph draws no VOP colours, and its labels are only the
    // signs, with or without the index: hide what it doesn't use.
    const stab = style === "stabilizer";
    $("#vop-colors").hidden = stab;
    const labelSelect = $<HTMLSelectElement>("#label-mode");
    const names: Record<string, Record<NodeStyle, string>> = {
      vop: { vop: "Vertex operator", custom: "Label, else vertex operator", stabilizer: "Signs only" },
      index: { vop: "Qubit index", custom: "Qubit index", stabilizer: "Qubit index and sign" },
      both: { vop: "Index and VOP", custom: "Label, index and VOP", stabilizer: "" },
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
    try {
      localStorage.setItem(NODE_STYLE_KEY, style);
    } catch {
      // Storage unavailable: the choice lasts for this page only.
    }
  };
  nodeStyle.addEventListener("change", () => {
    setNodeStyle(nodeStyle.value as NodeStyle);
    refresh();
  });
  try {
    const stored = localStorage.getItem(NODE_STYLE_KEY);
    if (stored === "stabilizer" || stored === "custom") setNodeStyle(stored);
  } catch {
    // Ignore unreadable storage.
  }
  $("#run-layout").addEventListener("click", () => void view.runLayout($<HTMLSelectElement>("#layout-name").value));
  $<HTMLInputElement>("#snap-grid").addEventListener("change", (e) => (view.snapToGrid = (e.target as HTMLInputElement).checked));
  $("#fit-view").addEventListener("click", () => view.fit());

  // ------------------------------------------------------------ custom drawing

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

  const addStyle = (qubits: number[] = []) => {
    const r = session.addStyle();
    run(r);
    if (!r.ok || !r.id) return;
    if (qubits.length) run(session.assignStyle(qubits, r.id), qubits);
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
        edit.textContent = editing === st.id ? "Editing" : "Edit";
        edit.disabled = editing === st.id;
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

  /** Right-click (or long-press) menu for the custom drawing. */
  const openMenu = (q: number | null, x: number, y: number) => {
    if (view.nodeStyle !== "custom") return;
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
        { kind: "separator" },
        {
          label: "Select qubits with this style",
          disabled: !style,
          run: () => style && selectStyle(style),
        },
      );
    } else {
      items.push(
        { kind: "header", label: "Custom drawing" },
        { label: "New style…", run: () => addStyle() },
        { label: "Edit styles…", run: () => openPanel("styles") },
        { kind: "separator" },
        { label: "Select all", run: () => view.selectAll() },
      );
    }
    menu.open(items, x, y);
  };
  view.onContextMenu = openMenu;
  // The ContextMenu key or Shift+F10 opens the menu for the selection.
  document.addEventListener("keydown", (e) => {
    if (menu.isOpen || view.nodeStyle !== "custom") return;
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
    root.setProperty("--grid-dot", luminance(t.background) < 0.2 ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.06)");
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
    ...CLIFFORDS.map(({ name, word, conj }) => {
      const dec = DECORATIONS[name];
      const drawing = dec
        ? [dec.hollow ? "hollow" : "solid", dec.loop && "loop", dec.z && "−", dec.x && "neighbours −"].filter(Boolean).join(", ")
        : "needs LC";
      const alias = CLIFFORD_ALIASES[name];
      const tr = document.createElement("tr");
      for (const text of [alias ? `${name} (${alias})` : name, word, ...conj.map((c) => c.replace("-", "−")), drawing]) {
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
  $("#export-json").addEventListener("click", () => download("clustersim.json", JSON.stringify(session.toJSON(), null, 1), "application/json"));
  $("#export-txt").addEventListener("click", () => download("clustersim.txt", session.log.join("\n") + "\n", "text/plain"));
  $("#export-svg").addEventListener("click", () => download("clustersim.svg", view.svg(), "image/svg+xml"));
  $("#export-png").addEventListener("click", () => download("clustersim.png", view.png(), "image/png"));

  // ------------------------------------------------------------ keyboard

  document.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select, [contenteditable]")) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const handled = () => e.preventDefault();

    if (mod && key === "z" && !e.shiftKey) return handled(), run(session.undo());
    if (mod && (key === "y" || (key === "z" && e.shiftKey))) return handled(), run(session.redo());
    if (mod && key === "c") {
      clipboard = view.selectedQubits;
      show({ ok: true, message: clipboard.length ? `Copied ${clipboard.length} qubit(s); paste with Ctrl+V` : "Nothing selected to copy" });
      return handled();
    }
    if (mod && key === "v") {
      if (!clipboard.length) return handled(), show({ ok: false, message: "Clipboard is empty" });
      const valid = clipboard.filter((q) => q < session.state.numNodes);
      return handled(), run(session.apply({ kind: "duplicate" }, valid), []);
    }
    if (mod && key === "a") return handled(), view.selectAll();
    if (mod || e.altKey) return;

    if (key === "escape") {
      if (!panel.hidden) closePanel();
      else view.clearSelection();
      return handled();
    }
    if (key === "backspace" || key === "delete") return handled(), apply({ kind: "removeNodes" });
    if (key === "n") return handled(), apply({ kind: "addNode" });
    if (key === "e") return handled(), apply({ kind: "edges", action: e.shiftKey ? "remove" : "toggle" });
    if (key === "h" && !e.shiftKey) return handled(), apply({ kind: "single", gate: "H" });
    if (key === "w" && !e.shiftKey) return handled(), apply({ kind: "single", gate: "LC" });
  });

  // ------------------------------------------------------------ start

  // Share links: #script=<move log>. Also handled when the hash changes on an open page.
  const sharedScript = () => new URLSearchParams(location.hash.slice(1)).get("script");
  window.addEventListener("hashchange", () => {
    const script = sharedScript();
    if (script) loadText(script);
  });
  const shared = sharedScript();
  if (!(shared && loadText(shared))) {
    // Start with a small example. It is not an undo step.
    const { state, log } = ClusterState.fromStringWithLog(EXAMPLES["Line (5)"]);
    session = new Session(state, [0, 1, 2, 3, 4].map((i) => ({ x: i * 90, y: 0 })), log.split("\n"));
    refresh([]);
    view.fit();
    show({ ok: true, message: "Ready. Select qubits, then apply a gate or measurement." });
  }
}

void main();
