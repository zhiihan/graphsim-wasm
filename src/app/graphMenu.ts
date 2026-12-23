// The graph's right-click (or long-press) menu.

import { GRAPH_CODES, LOSS_DECODING } from "../features";
import type { CodeTabs } from "./codeTabs";
import type { ContextMenu, MenuItem } from "./contextMenu";
import type { LossTab } from "./lossTab";
import type { Page } from "./page";
import type { StylesTab } from "./stylesTab";
import { fusionItems } from "./toolbar";
import { $, common } from "./util";

export interface GraphMenuDeps {
  menu: ContextMenu;
  styles: StylesTab;
  groupMenu: (qubits: number[]) => MenuItem[];
  codeTabs: CodeTabs;
  /** Null in a build without LOSS_DECODING. */
  lossTab: LossTab | null;
  openPanel: (tab: string) => void;
}

export function setupGraphMenu({ session, view, run, apply }: Page, { menu, styles, groupMenu, codeTabs, lossTab, openPanel }: GraphMenuDeps): void {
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
      items.push({ label: "Clear code", run: () => codeTabs.setInput(null) });
    } else {
      items.push({
        label: "Set as code input",
        disabled: qs.length !== 1 || !session.groupOf[qs[0]],
        hint: qs.length === 1 && !session.groupOf[qs[0]] ? "Group the code's qubits first (G)" : "Its group becomes the code (Code tab)",
        run: () => {
          codeTabs.setInput(qs[0]);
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
                swatch: styles.swatch(st),
                checked: style === st.id,
                hint: st.fill ? "Fixed colour, ignores the VOP" : undefined,
                run: () => run(session.assignStyle(qs, st.id)),
              }),
            ),
            { kind: "separator" },
            { label: "New style from these qubits…", run: () => styles.add(qs) },
            {
              label: "Edit styles…",
              run: () => {
                openPanel("styles");
                styles.edit(style ?? null);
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
          run: () => style && styles.select(style),
        },
        { kind: "separator" },
        { kind: "submenu", label: "Group", items: [...groupMenu(qs), { kind: "separator" }, { label: "Edit groups…", run: () => openPanel("groups") }] },
        ...(qs.length >= 2 && qs.length % 2 === 0
          ? [{ kind: "separator" } as MenuItem, { kind: "submenu", label: qs.length === 2 ? `Fuse ${qs.join(" and ")}` : "Fuse pairs", items: fusionItems(apply) } as MenuItem]
          : []),
        ...(GRAPH_CODES ? codeItems(qs) : []),
      );
    } else {
      items.push(
        { kind: "header", label: "Styles" },
        { label: "New style…", run: () => styles.add() },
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
}
