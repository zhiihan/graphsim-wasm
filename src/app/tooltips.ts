import Tooltip from "bootstrap/js/dist/tooltip";

/**
 * Bootstrap tooltips for every element with a `title`, including ones made or
 * retitled later (menu items, list rows, the status line). Elements keep using
 * a plain `title` attribute; the first hover hands it to a Bootstrap Tooltip.
 *
 * Like native tooltips they wait a moment on hover, show at once on keyboard
 * focus, show straight away when moving from one control to the next, and go
 * away on any click, key or scroll. Touch gets none, as before.
 */
export function initTooltips(root: Document = document) {
  const SHOW_DELAY = 400;
  /** After a tooltip hides, the next one within this time shows at once. */
  const WARM_TIME = 600;

  let current: HTMLElement | null = null;
  let timer = 0;
  let warmUntil = 0;
  let touch = false;

  const targetOf = (node: EventTarget | null) =>
    node instanceof Element ? node.closest<HTMLElement>("[title], [data-bs-original-title]") : null;

  const tipFor = (el: HTMLElement) => {
    const title = el.getAttribute("title");
    let tip = Tooltip.getInstance(el);
    if (tip && title !== null) {
      // Retitled since the last hover: dispose() puts the old title back, so set the new one again.
      tip.dispose();
      el.setAttribute("title", title);
      tip = null;
    }
    if (tip) return tip;
    if (!title && !el.getAttribute("data-bs-original-title")) return null;
    return new Tooltip(el, {
      trigger: "manual",
      // Inside a modal <dialog> the tooltip must live in the dialog's top layer.
      container: el.closest("dialog") ?? "body",
      placement: el.closest(".context-menu") ? "right" : "bottom",
      fallbackPlacements: ["bottom", "top", "right", "left"],
      // The toolbar scrolls sideways; don't let that clip or flip the tooltip.
      boundary: document.body,
      // Near the window edge, slide along the edge rather than jumping to the side.
      popperConfig: (config) => ({
        ...config,
        modifiers: (config.modifiers ?? []).map((m) => (m.name === "flip" ? { ...m, options: { ...m.options, altAxis: false } } : m)),
      }),
    });
  };

  const hide = () => {
    clearTimeout(timer);
    if (!current) return;
    const tip = Tooltip.getInstance(current);
    if (tip) {
      tip.hide();
      warmUntil = performance.now() + WARM_TIME;
    }
    current = null;
  };

  const show = (el: HTMLElement, delay: number) => {
    hide();
    current = el;
    const reveal = () => {
      if (current !== el || !el.isConnected) return;
      tipFor(el)?.show();
    };
    if (delay <= 0 || performance.now() < warmUntil) reveal();
    else timer = window.setTimeout(reveal, delay);
  };

  root.addEventListener("pointerover", (e) => (touch = e.pointerType === "touch"), true);
  root.addEventListener(
    "mouseover",
    (e) => {
      const el = targetOf(e.target);
      if (el === current) return;
      if (!el || touch) return hide();
      show(el, SHOW_DELAY);
    },
    true,
  );
  root.addEventListener(
    "mouseout",
    (e) => {
      if (current && !(e.relatedTarget instanceof Node && current.contains(e.relatedTarget))) hide();
    },
    true,
  );
  root.addEventListener(
    "focusin",
    (e) => {
      const el = targetOf(e.target);
      if (el && el === e.target && el.matches(":focus-visible")) show(el, 0);
    },
    true,
  );
  root.addEventListener("focusout", hide, true);
  for (const type of ["pointerdown", "keydown", "wheel"]) root.addEventListener(type, hide, true);
}
