// A small dropdown menu that opens at the pointer, with submenus, a ✓ mark,
// and an inline text box. Keyboard: arrows move, → / Enter open a submenu,
// ← / Esc go back, Enter runs an item. Closes on an outside click, Esc,
// scrolling the page, resizing the window, or close().

export type MenuItem =
  | { kind?: "item"; label: string; run: () => void; checked?: boolean; disabled?: boolean; swatch?: string; hint?: string; shortcut?: string }
  | { kind: "submenu"; label: string; items: MenuItem[]; disabled?: boolean }
  | { kind: "input"; label: string; value: string; placeholder?: string; hint?: string; submit: (text: string) => void }
  | { kind: "header"; label: string }
  | { kind: "separator" };

export class ContextMenu {
  private menus: HTMLElement[] = [];
  private onKey = (e: KeyboardEvent) => this.key(e);
  private onOutside = (e: Event) => {
    const t = e.target as Node;
    if (this.menus.some((m) => m.contains(t)) || this.ignore?.contains(t)) return;
    this.close();
  };
  private onClose = () => this.close();
  /** Called after the menu closes, for any reason. */
  onClosed: () => void = () => {};
  /** Clicks inside this element don't close the menu (a menu bar handles its own). */
  ignore: Element | null = null;
  /** ← or → on the top level, where there is no submenu to go into or back from. */
  onArrowOut: ((dir: -1 | 1) => void) | null = null;

  get isOpen() {
    return this.menus.length > 0;
  }

  /** Open at client coordinates (x, y), replacing any open menu. */
  open(items: MenuItem[], x: number, y: number) {
    this.close();
    this.openLevel(items, x, y, null);
    document.addEventListener("keydown", this.onKey, true);
    // A capture listener so clicks on the graph (which Cytoscape handles) still close the menu.
    document.addEventListener("pointerdown", this.onOutside, true);
    document.addEventListener("wheel", this.onClose, { capture: true, passive: true });
    window.addEventListener("resize", this.onClose);
    window.addEventListener("blur", this.onClose);
    this.focusItem(this.menus[0], 0);
  }

  close() {
    if (!this.menus.length) return;
    for (const m of this.menus) m.remove();
    this.menus = [];
    document.removeEventListener("keydown", this.onKey, true);
    document.removeEventListener("pointerdown", this.onOutside, true);
    document.removeEventListener("wheel", this.onClose, true);
    window.removeEventListener("resize", this.onClose);
    window.removeEventListener("blur", this.onClose);
    this.onClosed();
  }

  private openLevel(items: MenuItem[], x: number, y: number, anchor: HTMLElement | null) {
    const menu = document.createElement("div");
    menu.className = "context-menu dropdown-menu show shadow";
    menu.setAttribute("role", "menu");
    menu.addEventListener("contextmenu", (e) => e.preventDefault());
    for (const item of items) menu.append(this.row(item, menu));
    document.body.append(menu);
    this.menus.push(menu);

    // Keep it on screen: flip left of the pointer (or the parent menu) and up when needed.
    const r = menu.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = x;
    let top = y;
    if (anchor) {
      const a = anchor.getBoundingClientRect();
      left = a.right - 2;
      top = a.top - 5;
      if (left + r.width > vw - 4) left = a.left - r.width + 2;
    } else if (left + r.width > vw - 4) left = x - r.width;
    if (top + r.height > vh - 4) top = Math.max(4, vh - r.height - 4);
    menu.style.left = `${Math.max(4, left)}px`;
    menu.style.top = `${Math.max(4, top)}px`;
    return menu;
  }

  private row(item: MenuItem, menu: HTMLElement): HTMLElement {
    if (item.kind === "separator") {
      const hr = document.createElement("div");
      hr.className = "context-menu-separator dropdown-divider";
      hr.setAttribute("role", "separator");
      return hr;
    }
    if (item.kind === "header") {
      const h = document.createElement("div");
      h.className = "context-menu-header dropdown-header";
      h.textContent = item.label;
      return h;
    }
    if (item.kind === "input") {
      const wrap = document.createElement("label");
      wrap.className = "context-menu-input";
      const caption = document.createElement("span");
      caption.textContent = item.label;
      const input = document.createElement("input");
      input.type = "text";
      input.className = "form-control form-control-sm";
      input.value = item.value;
      input.placeholder = item.placeholder ?? "";
      input.spellcheck = false;
      input.setAttribute("role", "menuitem");
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          const text = input.value;
          this.close();
          item.submit(text);
        }
      });
      wrap.append(caption, input);
      if (item.hint) {
        const hint = document.createElement("small");
        hint.textContent = item.hint;
        wrap.append(hint);
      }
      return wrap;
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "context-menu-item dropdown-item";
    btn.setAttribute("role", "menuitem");
    btn.disabled = !!item.disabled;
    const check = document.createElement("span");
    check.className = "context-menu-check";
    check.textContent = item.kind !== "submenu" && item.checked ? "✓" : "";
    const label = document.createElement("span");
    label.className = "context-menu-label";
    label.textContent = item.label;
    btn.append(check);
    if (item.kind !== "submenu" && item.swatch) {
      const sw = document.createElement("span");
      sw.className = "context-menu-swatch";
      sw.innerHTML = item.swatch; // our own SVG markup, built from escaped values
      btn.append(sw);
    }
    btn.append(label);
    if (item.kind !== "submenu" && item.shortcut) {
      const keys = document.createElement("span");
      keys.className = "context-menu-shortcut";
      keys.textContent = item.shortcut;
      btn.append(keys);
    }

    if (item.kind === "submenu") {
      btn.setAttribute("aria-haspopup", "menu");
      const arrow = document.createElement("span");
      arrow.className = "context-menu-arrow";
      arrow.textContent = "▸";
      btn.append(arrow);
      const openSub = () => {
        if (btn.disabled) return;
        const level = this.menus.indexOf(menu);
        if (this.menus[level + 1]?.dataset.owner === item.label) return;
        this.closeAbove(level);
        const sub = this.openLevel(item.items, 0, 0, btn);
        sub.dataset.owner = item.label;
        btn.classList.add("open");
        return sub;
      };
      btn.addEventListener("pointerenter", () => void openSub());
      btn.addEventListener("click", () => {
        const sub = openSub();
        if (sub) this.focusItem(sub, 0);
      });
      (btn as HTMLButtonElement & { openSub?: () => HTMLElement | undefined }).openSub = openSub;
    } else {
      if (item.hint) btn.title = item.hint;
      btn.addEventListener("pointerenter", () => this.closeAbove(this.menus.indexOf(menu)));
      btn.addEventListener("click", () => {
        this.close();
        item.run();
      });
    }
    return btn;
  }

  /** Close the submenus deeper than `level`. */
  private closeAbove(level: number) {
    while (this.menus.length > level + 1) this.menus.pop()!.remove();
    this.menus[level]?.querySelectorAll(".context-menu-item.open").forEach((b) => b.classList.remove("open"));
  }

  private focusables(menu: HTMLElement): HTMLElement[] {
    return [...menu.querySelectorAll<HTMLElement>(".context-menu-item:not(:disabled), .context-menu-input input")];
  }

  private focusItem(menu: HTMLElement | undefined, i: number) {
    if (!menu) return;
    const all = this.focusables(menu);
    if (all.length) all[(i + all.length) % all.length].focus();
  }

  private key(e: KeyboardEvent) {
    const level = this.menus.findIndex((m) => m.contains(document.activeElement));
    const menu = this.menus[level] ?? this.menus.at(-1)!;
    const all = this.focusables(menu);
    const at = all.indexOf(document.activeElement as HTMLElement);
    const inInput = (document.activeElement as HTMLElement | null)?.tagName === "INPUT";
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    switch (e.key) {
      case "Escape":
        handled();
        if (level > 0) {
          const owner = this.menus[level - 1].querySelector<HTMLElement>(".context-menu-item.open");
          this.closeAbove(level - 1);
          owner?.focus();
        } else this.close();
        return;
      case "ArrowDown":
        handled();
        return this.focusItem(menu, at + 1);
      case "ArrowUp":
        handled();
        return this.focusItem(menu, at < 0 ? -1 : at - 1);
      case "ArrowRight": {
        if (inInput) return;
        const btn = document.activeElement as HTMLButtonElement & { openSub?: () => HTMLElement | undefined };
        if (btn.openSub && !btn.disabled) {
          handled();
          btn.openSub();
          this.focusItem(this.menus[level + 1], 0);
        } else if (this.onArrowOut && level <= 0) {
          handled();
          this.onArrowOut(1);
        }
        return;
      }
      case "ArrowLeft":
        if (inInput) return;
        if (level <= 0) {
          if (this.onArrowOut) {
            handled();
            this.onArrowOut(-1);
          }
          return;
        }
        handled();
        {
          const owner = this.menus[level - 1].querySelector<HTMLElement>(".context-menu-item.open");
          this.closeAbove(level - 1);
          owner?.focus();
        }
        return;
      case "Tab":
        handled();
        return this.focusItem(menu, at + (e.shiftKey ? -1 : 1));
      default:
        // Let typing reach the text box; swallow other keys so app shortcuts don't fire under the menu.
        if (!inInput && e.key !== "Enter" && e.key !== " ") handled();
    }
  }
}
