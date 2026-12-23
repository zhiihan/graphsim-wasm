// The dialogs: opening and closing them, and the ones that only show
// something (Help and Version).

import { CLIFFORD_ALIASES, CLIFFORDS } from "../core/clifford";
import { describeVop } from "../core/stabilizerGraph";
import type { Page } from "./page";
import { $ } from "./util";
import { versionRows, versionText } from "./version";

/** Open #dialog-<id>, closing any other. */
export const openDialog = (id: string) => {
  document.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach((d) => d.close());
  const d = $<HTMLDialogElement>(`#dialog-${id}`);
  d.showModal();
  return d;
};

export function setupDialogs({ copyText }: Page): void {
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
}
