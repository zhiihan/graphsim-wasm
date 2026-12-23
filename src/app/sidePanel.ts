// The side panel, docked on the right like a desktop app's format panel:
// State, Notation, Styles and other tabs that can each be closed, a drag
// handle to resize it, and its width, open state and closed tabs kept in
// local storage.

import { GRAPH_CODES, LOSS_DECODING } from "../features";
import { ContextMenu, type MenuItem } from "./contextMenu";
import { $ } from "./util";

export interface SidePanelDeps {
  /** The panel was opened or closed. */
  onToggle: (open: boolean) => void;
  /** A tab was picked. */
  onSelect: () => void;
}

export interface SidePanel {
  /** Whether the panel is open, and the tab it shows. */
  readonly prefs: { readonly open: boolean; readonly tab: string };
  /** Open the panel, at a tab if given. */
  open(tab?: string): void;
  close(): void;
  toggle(): void;
}

export function setupSidePanel({ onToggle, onSelect }: SidePanelDeps): SidePanel {
  const PANEL_KEY = "graphsim-wasm.panel";
  const PANEL_DEFAULT_W = 320;
  const panel = $("#panel");
  const resizer = $("#panel-resizer");
  const panelPrefs = { open: window.innerWidth > 700, width: PANEL_DEFAULT_W, tab: "state", closed: [] as string[] };
  try {
    Object.assign(panelPrefs, JSON.parse(localStorage.getItem(PANEL_KEY) ?? "{}"));
  } catch {
    // Ignore unreadable storage.
  }
  const savePanel = () => {
    try {
      localStorage.setItem(PANEL_KEY, JSON.stringify(panelPrefs));
    } catch {
      // Storage unavailable: the layout lasts for this page only.
    }
  };
  const clampWidth = (w: number) => Math.round(Math.min(Math.max(w, 240), Math.max(240, window.innerWidth * 0.7)));
  const setPanelWidth = (w: number, save = true) => {
    panelPrefs.width = clampWidth(w);
    document.documentElement.style.setProperty("--panel-w", `${panelPrefs.width}px`);
    resizer.setAttribute("aria-valuenow", String(panelPrefs.width));
    if (save) savePanel();
  };
  const setPanelOpen = (open: boolean) => {
    panel.hidden = resizer.hidden = !open;
    panelPrefs.open = open;
    $("#toggle-panel").setAttribute("aria-pressed", String(open));
    savePanel();
    onToggle(open);
  };
  // Tabs of features this build leaves out (see features.ts). Their sections
  // stay in the page, hidden, as only these buttons open them.
  if (!GRAPH_CODES) $('#panel [role=tab][data-tab="code"]').remove();
  if (!LOSS_DECODING) $('#panel [role=tab][data-tab="loss"]').remove();
  const tabButtons = [...panel.querySelectorAll<HTMLButtonElement>("[role=tab]")];
  const isClosed = (b: HTMLButtonElement) => panelPrefs.closed.includes(b.dataset.tab!);
  /** Show a tab, reopening it if it was closed. */
  const selectTab = (name: string) => {
    panelPrefs.closed = panelPrefs.closed.filter((t) => t !== name);
    for (const b of tabButtons) {
      const active = b.dataset.tab === name;
      b.setAttribute("aria-selected", String(active));
      b.classList.toggle("active", active);
      b.parentElement!.classList.toggle("active", active);
      b.parentElement!.hidden = isClosed(b);
    }
    $("#reopen-tab").hidden = !tabButtons.some(isClosed);
    panel.querySelectorAll<HTMLElement>(".tab").forEach((t) => (t.hidden = t.dataset.tab !== name));
    panelPrefs.tab = name;
    savePanel();
    onSelect();
  };
  const openPanel = (tab?: string) => {
    if (tab) selectTab(tab);
    setPanelOpen(true);
  };
  const closePanel = () => setPanelOpen(false);
  /** Close a tab. If it was showing, the next one takes its place, or the one before. */
  const closeTab = (name: string) => {
    const open = tabButtons.filter((b) => !isClosed(b));
    // The last tab goes with the panel, so the panel is never empty when it comes back.
    if (open.length <= 1) return closePanel();
    const at = open.findIndex((b) => b.dataset.tab === name);
    panelPrefs.closed.push(name);
    const next = panelPrefs.tab === name ? (open[at + 1] ?? open[at - 1]).dataset.tab! : panelPrefs.tab;
    selectTab(next);
    tabButtons.find((b) => b.dataset.tab === next)!.focus();
  };
  const togglePanel = () => setPanelOpen(!panelPrefs.open);
  $("#toggle-panel").addEventListener("click", togglePanel);
  $("#close-panel").addEventListener("click", closePanel);
  for (const b of tabButtons) {
    b.addEventListener("click", () => selectTab(b.dataset.tab!));
    // The × sits beside the tab's button, as a button can't hold another one.
    const item = document.createElement("div");
    item.className = "tab-item";
    item.setAttribute("role", "presentation");
    const close = document.createElement("button");
    close.type = "button";
    close.className = "btn-close";
    close.title = `Close the ${b.textContent} tab`;
    close.setAttribute("aria-label", close.title);
    close.addEventListener("click", () => closeTab(b.dataset.tab!));
    b.replaceWith(item);
    item.append(b, close);
  }
  const reopenMenu = new ContextMenu();
  const reopenButton = $("#reopen-tab");
  reopenMenu.ignore = reopenButton;
  reopenMenu.onClosed = () => reopenButton.setAttribute("aria-expanded", "false");
  reopenButton.addEventListener("click", () => {
    if (reopenMenu.isOpen) return reopenMenu.close();
    const r = reopenButton.getBoundingClientRect();
    const items = tabButtons.filter(isClosed).map((b): MenuItem => ({ label: b.textContent!, run: () => openPanel(b.dataset.tab) }));
    const reopenAll = () => {
      panelPrefs.closed = [];
      selectTab(panelPrefs.tab);
    };
    if (items.length > 1) items.push({ kind: "separator" }, { label: "Reopen all", run: reopenAll });
    reopenMenu.open(items, r.left, r.bottom + 1);
    reopenButton.setAttribute("aria-expanded", "true");
  });

  resizer.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    resizer.classList.add("dragging");
    const startX = e.clientX;
    const startW = panelPrefs.width;
    const move = (m: PointerEvent) => setPanelWidth(startW + startX - m.clientX, false);
    const up = () => {
      resizer.classList.remove("dragging");
      resizer.removeEventListener("pointermove", move);
      resizer.removeEventListener("pointerup", up);
      resizer.removeEventListener("pointercancel", up);
      savePanel();
    };
    resizer.addEventListener("pointermove", move);
    resizer.addEventListener("pointerup", up);
    resizer.addEventListener("pointercancel", up);
  });
  resizer.addEventListener("dblclick", () => setPanelWidth(PANEL_DEFAULT_W));
  resizer.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 64 : 16;
    if (e.key === "ArrowLeft") setPanelWidth(panelPrefs.width + step);
    else if (e.key === "ArrowRight") setPanelWidth(panelPrefs.width - step);
    else return;
    e.preventDefault();
  });
  window.addEventListener("resize", () => setPanelWidth(panelPrefs.width, false));
  resizer.setAttribute("aria-valuemin", "240");
  setPanelWidth(panelPrefs.width, false);
  if (!Array.isArray(panelPrefs.closed)) panelPrefs.closed = [];
  // The saved tab, unless this build leaves it out.
  const openTabs = tabButtons.filter((b) => !isClosed(b)).map((b) => b.dataset.tab!);
  selectTab(openTabs.includes(panelPrefs.tab) ? panelPrefs.tab : (openTabs[0] ?? "state"));
  setPanelOpen(panelPrefs.open);

  return { prefs: panelPrefs, open: openPanel, close: closePanel, toggle: togglePanel };
}
