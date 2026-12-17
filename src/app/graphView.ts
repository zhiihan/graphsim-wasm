// Cytoscape.js view of a Session: draws qubits and edges, tracks the
// selection in click order, and writes dragged positions back.

import cytoscape, { type Core, type NodeSingular } from "cytoscape";
import type { Position, Session } from "./session";
import { cloneTheme, DEFAULT_PRESET, PRESETS, textColorOn, type Theme } from "./palette";
import { stabilizerGraph } from "../core/stabilizerGraph";

export type LabelMode = "vop" | "index" | "both" | "none";
/** "vop": coloured nodes with VOP labels. "stabilizer": Elliott–Eastin–Caves stabilizer graph. */
export type NodeStyle = "vop" | "stabilizer";

interface NodeData {
  vop: string;
  hollow?: boolean;
  loop?: boolean;
  negative?: boolean;
}

const GRID = 25;

export class GraphView {
  readonly cy: Core;
  labelMode: LabelMode = "vop";
  snapToGrid = false;
  nodeStyle: NodeStyle = "vop";
  /**
   * In the stabilizer-graph style: qubits where a local complementation was
   * applied to draw the graph, or null when the drawing failed and fell back
   * to the VOP style.
   */
  rewrites: number[] | null = [];
  /** Selected qubits in the order they were selected. */
  private order: number[] = [];
  onSelectionChange: () => void = () => {};
  private theme: Theme = cloneTheme(PRESETS[DEFAULT_PRESET].theme);

  constructor(
    container: HTMLElement,
    private session: () => Session,
  ) {
    this.cy = cytoscape({
      container,
      // 10x the original 0.3 step, so each wheel tick zooms well past Cytoscape's default.
      wheelSensitivity: 3,
      minZoom: 0.1,
      maxZoom: 10,
      boxSelectionEnabled: true,
      // Click selects one element; Ctrl/Cmd/Shift-click adds; modifier-drag box-selects.
      selectionType: "single",
      style: this.stylesheet(),
    });
    this.enableMiddleMousePan(container);
    this.enableRightButtonAsShiftLeft(container);
    this.enableLongPressBoxSelect(container);

    this.cy.on("select", "node", (e) => {
      const q = Number(e.target.id());
      if (!this.order.includes(q)) this.order.push(q);
      this.onSelectionChange();
    });
    this.cy.on("unselect", "node", (e) => {
      const q = Number(e.target.id());
      this.order = this.order.filter((x) => x !== q);
      this.onSelectionChange();
    });
    this.cy.on("select unselect", "edge", () => this.onSelectionChange());

    this.cy.on("dragfree", "node", (e) => {
      const node: NodeSingular = e.target;
      let pos = node.position();
      if (this.snapToGrid) {
        pos = { x: Math.round(pos.x / GRID) * GRID, y: Math.round(pos.y / GRID) * GRID };
        node.position(pos);
      }
      this.session().setPosition(Number(node.id()), pos);
    });
  }

  /** Holding the middle mouse button and dragging pans the camera, over nodes too. */
  private enableMiddleMousePan(container: HTMLElement) {
    let last: { x: number; y: number } | null = null;

    const move = (e: MouseEvent) => {
      if (!last) return;
      this.cy.panBy({ x: e.clientX - last.x, y: e.clientY - last.y });
      last = { x: e.clientX, y: e.clientY };
    };
    const stop = (e: MouseEvent) => {
      if (e.button !== 1 || !last) return;
      last = null;
      container.style.cursor = "";
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("mouseup", stop, true);
    };

    // Capture phase, so Cytoscape never sees the middle-button gesture, and
    // preventDefault stops the browser's middle-click autoscroll.
    container.addEventListener(
      "mousedown",
      (e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        e.stopPropagation();
        last = { x: e.clientX, y: e.clientY };
        container.style.cursor = "grabbing";
        window.addEventListener("mousemove", move, true);
        window.addEventListener("mouseup", stop, true);
      },
      true,
    );
    // Some browsers open links or paste on middle click; nothing here should.
    container.addEventListener("auxclick", (e) => {
      if (e.button === 1) e.preventDefault();
    });
  }

  /**
   * Right-button click and drag behave exactly like Shift+left: a click adds to
   * the selection and a drag on the background box-selects. The real right-button
   * events are swallowed and replayed to Cytoscape as Shift+left-button events.
   */
  private enableRightButtonAsShiftLeft(container: HTMLElement) {
    let active = false;

    const replay = (e: MouseEvent, type: string, buttons: number) => {
      e.preventDefault();
      e.stopPropagation();
      e.target?.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX: e.clientX,
          clientY: e.clientY,
          screenX: e.screenX,
          screenY: e.screenY,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          shiftKey: true,
          button: 0,
          buttons,
        }),
      );
    };
    const move = (e: MouseEvent) => {
      if (e.isTrusted) replay(e, "mousemove", 1);
    };
    const up = (e: MouseEvent) => {
      if (!e.isTrusted || e.button !== 2) return;
      active = false;
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("mouseup", up, true);
      replay(e, "mouseup", 0);
    };

    container.addEventListener(
      "mousedown",
      (e) => {
        if (!e.isTrusted || e.button !== 2 || active) return;
        active = true;
        window.addEventListener("mousemove", move, true);
        window.addEventListener("mouseup", up, true);
        replay(e, "mousedown", 1);
      },
      true,
    );
    // No browser context menu on the graph, including when a drag ends there.
    container.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  /**
   * Touch screens have no Shift key, so a long press on the background followed
   * by a drag draws a selection box. Like Shift-drag, it adds to the selection.
   * A quick drag still pans and two fingers still pinch-zoom.
   */
  private enableLongPressBoxSelect(container: HTMLElement) {
    const HOLD_MS = 400;
    const SLOP_PX = 10;
    let timer: number | undefined;
    let start: { x: number; y: number } | null = null;
    let box: HTMLDivElement | null = null;

    const rel = (t: Touch) => {
      const r = container.getBoundingClientRect();
      return { x: t.clientX - r.left, y: t.clientY - r.top };
    };
    const cancelHold = () => {
      clearTimeout(timer);
      timer = undefined;
    };
    const drawBox = (p: { x: number; y: number }) => {
      if (!box || !start) return;
      Object.assign(box.style, {
        left: `${Math.min(start.x, p.x)}px`,
        top: `${Math.min(start.y, p.y)}px`,
        width: `${Math.abs(p.x - start.x)}px`,
        height: `${Math.abs(p.y - start.y)}px`,
      });
    };

    const begin = () => {
      timer = undefined;
      if (!start) return;
      // Tell Cytoscape the touch is over, so it neither pans nor taps.
      window.dispatchEvent(new Event("touchcancel"));
      box = document.createElement("div");
      // Same look as Cytoscape's own Shift-drag selection box.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const core = (name: string) => (this.cy.style() as any).core(name).value;
      const rgba = (c: number[]) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${core("selection-box-opacity")})`;
      Object.assign(box.style, {
        position: "absolute",
        zIndex: "2",
        pointerEvents: "none",
        boxSizing: "border-box",
        background: rgba(core("selection-box-color")),
        border: `${core("selection-box-border-width")}px solid ${rgba(core("selection-box-border-color"))}`,
      });
      container.appendChild(box);
      drawBox(start);
      navigator.vibrate?.(20);
      window.addEventListener("touchmove", move, { capture: true, passive: false });
      window.addEventListener("touchend", end, true);
      window.addEventListener("touchcancel", end, true);
    };
    const move = (e: TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.touches[0]) drawBox(rel(e.touches[0]));
    };
    const end = (e: TouchEvent) => {
      if (!e.isTrusted) return; // our own touchcancel for Cytoscape
      e.stopPropagation();
      window.removeEventListener("touchmove", move, true);
      window.removeEventListener("touchend", end, true);
      window.removeEventListener("touchcancel", end, true);
      const t = e.changedTouches[0];
      if (box && start && t && e.type === "touchend") this.selectInBox(start, rel(t));
      box?.remove();
      box = null;
      start = null;
    };

    container.addEventListener(
      "touchstart",
      (e) => {
        cancelHold();
        if (box || e.touches.length !== 1) return void (start = null);
        const p = rel(e.touches[0]);
        const onNode = this.cy.nodes().some((n) => {
          const b = n.renderedBoundingBox();
          return p.x >= b.x1 && p.x <= b.x2 && p.y >= b.y1 && p.y <= b.y2;
        });
        if (onNode) return void (start = null); // long-press-drag on a node still moves it
        start = p;
        timer = window.setTimeout(begin, HOLD_MS);
      },
      true,
    );
    container.addEventListener(
      "touchmove",
      (e) => {
        if (timer === undefined || !start || !e.touches[0]) return;
        const p = rel(e.touches[0]);
        if (Math.hypot(p.x - start.x, p.y - start.y) > SLOP_PX || e.touches.length > 1) cancelHold();
      },
      true,
    );
    container.addEventListener("touchend", cancelHold, true);
    container.addEventListener("touchcancel", (e) => e.isTrusted && cancelHold(), true);
  }

  /** Add the nodes inside a rendered-coordinate box, and edges between them, to the selection. */
  private selectInBox(a: { x: number; y: number }, b: { x: number; y: number }) {
    const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x);
    const y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
    const nodes = this.cy.nodes().filter((n) => {
      const bb = n.renderedBoundingBox();
      return bb.x1 <= x2 && bb.x2 >= x1 && bb.y1 <= y2 && bb.y2 >= y1;
    });
    this.cy.batch(() => {
      nodes.select();
      nodes.edgesWith(nodes).select();
    });
  }

  private stylesheet(): cytoscape.StylesheetStyle[] {
    const t = this.theme;
    return [
      {
        selector: "node",
        style: {
          "background-color": "data(color)",
          "border-width": 2,
          "border-color": t.border,
          label: "data(label)",
          "text-wrap": "wrap",
          "text-valign": "center",
          "text-halign": "center",
          "font-size": 11,
          "font-family": "SFMono-Regular, Menlo, Consolas, monospace",
          color: "data(textColor)",
          width: 34,
          height: 34,
        },
      },
      {
        selector: "node:selected",
        style: { "border-width": 4, "border-color": t.selection, "overlay-opacity": 0 },
      },
      {
        selector: "edge",
        style: { width: 2.5, "line-color": t.edge, "curve-style": "straight" },
      },
      {
        selector: "edge:selected",
        style: { "line-color": t.selection, width: 4 },
      },
      {
        selector: "edge.loop",
        style: {
          "curve-style": "bezier",
          "loop-direction": "0deg",
          "loop-sweep": "-60deg",
          "control-point-step-size": 46,
        },
      },
    ];
  }

  get colors(): Theme {
    return cloneTheme(this.theme);
  }

  /** Change the colours and repaint without touching positions or the selection. */
  setTheme(theme: Theme) {
    this.theme = cloneTheme(theme);
    this.cy.style(this.stylesheet());
    this.cy.batch(() => {
      this.cy.nodes().forEach((n) => {
        n.data(this.paint(Number(n.id()), n.data()));
      });
    });
  }

  /** Fill, label colour and label of a node. */
  private paint(i: number, d: NodeData) {
    const color =
      d.hollow === undefined ? (this.theme.vop[d.vop] ?? "#cccccc") : d.hollow ? this.theme.background : this.theme.border;
    return { color, textColor: textColorOn(color), label: this.label(i, d) };
  }

  get selectedQubits(): number[] {
    return [...this.order];
  }

  get selectedEdges(): [number, number][] {
    return this.cy
      .edges(":selected")
      .map((e) => [Number(e.source().id()), Number(e.target().id())] as [number, number]);
  }

  /** Redraw from the session. `keep` is the selection to restore (in order). */
  render(keep: number[] = []) {
    const s = this.session();
    const vops = s.state.vertexOperators;
    const firstDraw = this.cy.nodes().length === 0;

    let nodes: NodeData[] = vops.map((vop) => ({ vop }));
    let edges = s.state.edges();
    let loops: number[] = [];
    let edgesSelectable = true;
    this.rewrites = [];
    if (this.nodeStyle === "stabilizer") {
      try {
        const g = stabilizerGraph(s.state);
        nodes = g.nodes.map((n, i) => ({ vop: vops[i], ...n }));
        edges = g.edges;
        loops = g.nodes.flatMap((n, i) => (n.loop ? [i] : []));
        this.rewrites = g.rewrites;
        // Edges drawn after a rewrite are not the stored graph's, so editing them would be misleading.
        edgesSelectable = g.rewrites.length === 0;
      } catch {
        this.rewrites = null;
      }
    }

    this.order = [];
    this.cy.batch(() => {
      this.cy.elements().remove();
      this.cy.add([
        ...nodes.map((d, i) => ({
          group: "nodes" as const,
          data: { id: String(i), ...d, ...this.paint(i, d) },
          classes: d.hollow === undefined ? "" : "stabilizer",
          position: { ...s.positions[i] },
        })),
        ...edges.map(([u, v]) => ({
          group: "edges" as const,
          data: { id: `e${u}-${v}`, source: String(u), target: String(v) },
          selectable: edgesSelectable,
        })),
        ...loops.map((i) => ({
          group: "edges" as const,
          data: { id: `l${i}`, source: String(i), target: String(i) },
          classes: "loop",
          selectable: false,
        })),
      ]);
    });
    for (const q of keep) {
      if (q < vops.length) this.cy.getElementById(String(q)).select();
    }
    if (firstDraw && vops.length) this.fit();
    this.onSelectionChange();
  }

  private label(i: number, d: NodeData): string {
    if (d.hollow !== undefined) {
      // Stabilizer graph: the sign is part of the drawing, so it stays whatever the label mode.
      const sign = d.negative ? "−" : "";
      if (this.labelMode === "index" || this.labelMode === "both") return sign ? `${i}\n${sign}` : String(i);
      return sign;
    }
    switch (this.labelMode) {
      case "vop":
        return d.vop;
      case "index":
        return String(i);
      case "both":
        return `${i}\n${d.vop}`;
      default:
        return "";
    }
  }

  relabel() {
    this.cy.nodes().forEach((n) => {
      n.data("label", this.label(Number(n.id()), n.data()));
    });
  }

  selectAll() {
    this.cy.nodes().select();
  }

  clearSelection() {
    this.cy.$(":selected").unselect();
  }

  fit() {
    this.cy.fit(undefined, 40);
    if (this.cy.zoom() > 2) {
      this.cy.zoom(2);
      this.cy.center();
    }
  }

  /** Run a Cytoscape layout and store the resulting positions. */
  runLayout(name: string): Promise<void> {
    return new Promise((resolve) => {
      const layout = this.cy.layout({ name, animate: false, fit: true, padding: 40 } as cytoscape.LayoutOptions);
      layout.one("layoutstop", () => {
        const s = this.session();
        this.cy.nodes().forEach((n) => s.setPosition(Number(n.id()), n.position()));
        resolve();
      });
      layout.run();
    });
  }

  png(): string {
    return this.cy.png({ full: true, scale: 2, bg: this.theme.background });
  }

  /** Standalone SVG of the current drawing. */
  svg(): string {
    const nodes = this.cy.nodes();
    if (nodes.length === 0) return `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`;
    const r = 17;
    const bb = nodes.boundingBox({ includeLabels: false });
    const pad = 20;
    const x0 = bb.x1 - pad;
    const y0 = bb.y1 - pad;
    const w = bb.w + 2 * pad;
    const h = bb.h + 2 * pad;
    const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const pos = (id: string): Position => this.cy.getElementById(id).position();
    const lines = this.cy
      .edges(":simple")
      .map((e) => {
        const a = pos(e.source().id());
        const b = pos(e.target().id());
        return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;
      })
      .join("\n    ");
    const loops = this.cy
      .edges(".loop")
      .map((e) => {
        const p = e.source().position();
        return `<circle cx="${p.x}" cy="${p.y - r - 7}" r="11" fill="none"/>`;
      })
      .join("\n    ");
    const circles = nodes
      .map((n) => {
        const p = n.position();
        const label = String(n.data("label") ?? "")
          .split("\n")
          .map((t, i, all) => `<tspan x="${p.x}" dy="${i === 0 ? (1 - all.length) * 0.6 + 0.35 : 1.2}em">${esc(t)}</tspan>`)
          .join("");
        return `<circle cx="${p.x}" cy="${p.y}" r="${r}" fill="${n.data("color")}"/><text x="${p.x}" y="${p.y}" fill="${n.data("textColor")}">${label}</text>`;
      })
      .join("\n    ");
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${w} ${h}" width="${w}" height="${h}">
  <rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="${this.theme.background}"/>
  <g stroke="${this.theme.edge}" stroke-width="2.5">
    ${lines}
    ${loops}
  </g>
  <g stroke="${this.theme.border}" stroke-width="2" font-family="Menlo, Consolas, monospace" font-size="11" text-anchor="middle">
    ${circles.replace(/<text /g, '<text stroke="none" ')}
  </g>
</svg>
`;
  }
}

