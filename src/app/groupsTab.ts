// The Groups tab: the list of groups, and the selected qubits' group.

import type { MenuItem } from "./contextMenu";
import type { Page } from "./page";
import { $, common } from "./util";

export interface GroupsTab {
  /** Put qubits (the selected ones, if not given) in a new group. */
  group(qubits?: number[]): void;
  ungroup(qubits?: number[]): void;
  /** The "Group" submenu for the right-click menu and the Edit menu. */
  menu(qubits: number[]): MenuItem[];
  render(): void;
  /** The selection changed: show its group. */
  selectionChanged(): void;
}

export function setupGroupsTab({ session, view, show, run }: Page): GroupsTab {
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

  return { group: groupSelection, ungroup: ungroupSelection, menu: groupMenu, render: renderGroups, selectionChanged: updateGroupControls };
}
