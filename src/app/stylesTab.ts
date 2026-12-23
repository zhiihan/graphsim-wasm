// The Styles tab: named node styles, and the selected qubits' style and label.

import type { Page } from "./page";
import { OUTLINES, SHAPES, svgOutline, type Outline, type QubitStyle, type Shape } from "./qubitStyles";
import { $, common } from "./util";

export interface StylesTab {
  /** A small SVG picture of a style, for lists and menus. */
  swatch(style: QubitStyle): string;
  /** Add a style, give it to `qubits`, and edit it. */
  add(qubits?: number[]): Promise<void>;
  /** Open a style in the tab's editor, or close the editor. */
  edit(id: string | null): void;
  /** Select the qubits with a style. */
  select(id: string): void;
  render(): void;
  /** The selection changed: show its style and label. */
  selectionChanged(): void;
}

export function setupStylesTab({ session, view, show, run }: Page, openPanel: (tab: string) => void): StylesTab {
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

  const renderStyles = () => {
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

  const qubitStyle = $<HTMLSelectElement>("#qubit-style");
  const qubitLabel = $<HTMLInputElement>("#qubit-label");
  const updateQubitControls = () => {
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

  return { swatch: styleSwatch, add: addStyle, edit: editStyle, select: selectStyle, render: renderStyles, selectionChanged: updateQubitControls };
}
