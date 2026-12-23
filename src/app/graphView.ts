// Cytoscape.js view of a Session: draws qubits and edges, tracks the
// selection in click order, and writes dragged positions back.

import cytoscape, { type Core, type ElementDefinition, type NodeSingular } from "cytoscape";
import type { Position } from "./sessionData";
import type { RemoteSession } from "./remoteSession";
import { layout, type LayoutName } from "./layouts";
import { BOX_PAD, caption, cutColor, splitLayout, splitText } from "./splitLayout";
import { cloneTheme, DEFAULT_PRESET, NOISE_COLORS, PAULI_COLORS, PRESETS, stabilizerColors, textColorOn, ZX_COLORS, type Theme } from "./palette";
import { cytoscapeShape, expandLabel, outlineWidth, svgOutline, type Outline, type QubitStyle, type Shape } from "./qubitStyles";

export type LabelMode = "vop" | "index" | "both" | "none";
/**
 * "vop": coloured nodes with VOP labels. "stabilizer": Elliott–Eastin–Caves
 * stabilizer graph. Either way, qubits with a named style (or their own label)
 * get its shape, outline and label on top; the fill stays the drawing's
 * unless the style sets a fixed colour.
 */
export type NodeStyle = "vop" | "stabilizer";

interface NodeData {
  vop: string;
  hollow?: boolean;
  loop?: boolean;
  negative?: boolean;
  shape?: Shape;
  outline?: Outline;
  /** Custom style: fixed fill colour that replaces the VOP colour. */
  fixedFill?: string;
  /** Custom style: label text (already expanded) that replaces the VOP name. */
  text?: string;
  /** Custom style: name of the qubit's style, for the tooltip. */
  styleName?: string;
}

/**
 * A stabilizer-graph node's Z-spider phase in ZX notation: the sign (Z) is π
 * and the loop (S) is π/2, so both together are 3π/2.
 */
function zxPhase(d: NodeData): string {
  const quarters = (d.negative ? 2 : 0) + (d.loop ? 1 : 0);
  return ["", "π/2", "π", "3π/2"][quarters];
}

/** Pixels a right-button press may move and still count as a click (not a pan). */
const CLICK_SLOP = 4;
const NODE_SIZE = 34;
/** Qubits are the nodes with no children; a group is a compound node around its qubits. */
const QUBITS = "node:childless[!marker]";
/** In the split view, the squares that stand for the other side of a split. */
const MARKERS = "node[?marker]";
const GROUPS = "node:parent";
/** Space between a group's box and its qubits. */
const GROUP_PAD = 14;
/** Cytoscape id of a group's box: not a number, so it can't be taken for a qubit. */
/** A halo on a qubit: a Pauli, or T for the target of an arbitrary-basis measurement. */
export type PauliMark = "X" | "Y" | "Z" | "T";

const groupNodeId = (id: string) => `group:${id}`;
const splitBoxId = (i: number) => `split:${i}`;
const markerId = (v: number) => `marker:${v}`;
const MARKER_COLOR = "#f5b301";
const SPLIT_BOX_COLOR = "#64748b";
/** The dashed link of a marker pair. */
const LINK_DASH = [7, 5];
const LINK_WIDTH = 2;
const LINK_WIDTH_ACTIVE = 5;
const SVG_NS = "http://www.w3.org/2000/svg";

/** An element as render wants it; see GraphView.syncElements. */
interface Spec {
  id: string;
  data?: Record<string, unknown>;
  /** Nodes: the group box it sits in, or null. */
  parent?: string | null;
  classes?: string;
  position?: Position;
  selectable?: boolean;
  /** Edges: the qubits it joins. */
  source?: string;
  target?: string;
}

/** Set the fields of `data` that differ, and drop fields no longer present (undefined counts as absent). */
function updateData(e: cytoscape.SingularElementArgument, data: Record<string, unknown>) {
  const old = e.data() as Record<string, unknown>;
  const changed: Record<string, unknown> = {};
  let any = false;
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined && old[k] !== v) {
      changed[k] = v;
      any = true;
    }
  }
  if (any) e.data(changed);
  const gone = Object.keys(old).filter((k) => k !== "id" && k !== "parent" && old[k] !== undefined && data[k] === undefined);
  if (gone.length) e.removeData(gone.join(" "));
}

const classesOf = (e: cytoscape.SingularElementArgument) => (e.classes() as unknown as string[]).join(" ");

/**
 * Grid step in graph units: a minor line every 20 units, so a node is about
 * 1.7 cells wide, and a major line every 4 minor lines, as in draw.io.
 * Snapping uses the minor step, so a snapped node centre always sits on a
 * drawn line crossing.
 */
const GRID = 20;
/**
 * With more nodes and edges than this, draw more cheaply: edges centre to
 * centre (Cytoscape's "haystack" edges skip working out where each line meets
 * the node outlines), and node labels only once zoomed in far enough to read.
 */
const LARGE_GRAPH = 5000;
/** In a large graph, labels show from this zoom (11 px text drawn at about 6 px). */
const LABEL_MIN_ZOOM = 0.55;
const GRID_MAJOR_EVERY = 4;
/** Below this many screen pixels between minor lines, draw coarser lines (like draw.io). */
const GRID_MIN_PX = 8;

export class GraphView {
  readonly cy: Core;
  labelMode: LabelMode = "vop";
  snapToGrid = false;
  nodeStyle: NodeStyle = "vop";
  /**
   * Stabilizer graph in ZX-calculus colours: a solid node (a qubit in |+>, a Z
   * spider) is green, a hollow one (H applied, so a basis state, an X spider)
   * red, and edges (CZ, so Hadamard edges) blue. Loops and signs become the
   * spider's phase (π/2 and π). The VOP drawing is unchanged.
   */
  zxColors = false;
  /**
   * Stabilizer graph outside ZX mode: write each node's loop (S) and sign (Z)
   * as a phase (π/2, π, 3π/2) instead of drawing a loop and a minus sign.
   * ZX mode always shows phases.
   */
  showPhases = false;
  /**
   * Noise of the circuit shot being shown: qubits lost since their last
   * reset, and the Pauli frame (the noise each qubit carries). Drawn as a
   * dashed, faded qubit and an amber halo. Null when no shot is shown.
   */
  private noise: { lost: Set<number>; frame: string } | null = null;
  /**
   * Code marks: the code's input vertex, with a double border in the selection colour, and
   * a highlighted Pauli operator, a halo per qubit in PAULI_COLORS.
   */
  /** Halos shaded by how much noise each qubit takes from a circuit's channels (Circuit tab). */
  private heat = new Map<number, { color: string; opacity: number }>();
  private marks: { input: number | null; paulis: Map<number, PauliMark>; lost: Set<number> } = { input: null, paulis: new Map(), lost: new Set() };
  /**
   * Draw the graph's split decomposition instead of the graph: a box per node
   * of the tree, with squares for the markers and a dashed link per marker
   * pair. Drawing only: the state, its edges, the user's groups and the
   * stored positions stay as they are. Takes effect at the next render.
   */
  splitView = false;
  private linkLayer: SVGSVGElement;
  private linksPending = false;
  /** Where the split view draws each qubit and marker, and the decomposition that is laid out so. */
  private splitAt = new Map<number, Position>();
  private splitKey = "";
  /** The split view's highlighted split, or null. */
  activeSplit: number | null = null;
  /** A marker or a dashed link was clicked. */
  onSplitClick: (split: number) => void = () => {};
  /** Write qubit numbers whatever the label mode, for a drawing that refers to them. Takes effect at the next render. */
  forceIndex = false;
  /** A cut to show (split view): a halo on the qubits of one side, and the edges across it in the cut's colour. */
  private cut: { side: Set<number>; color: string } | null = null;
  /** Whether loops and signs are written as phases. */
  get phases(): boolean {
    return this.zxColors || this.showPhases;
  }
  /**
   * In the stabilizer-graph style: qubits where a local complementation was
   * applied to draw the graph, or null when the drawing failed and fell back
   * to the VOP style.
   */
  rewrites: number[] | null = [];
  /** The drawing has more than LARGE_GRAPH nodes and edges. */
  private large = false;
  /** Node labels are hidden: a large graph, zoomed out past LABEL_MIN_ZOOM. */
  private labelsHidden = false;
  /** Neighbours of each qubit through the edges drawn (no loops), for counting the edges in a selection. */
  private drawnAdj: number[][] = [];
  /** Ids of the selected edges, kept from select events so they need no scan of every edge. */
  private selectedEdgeIds = new Set<string>();
  /** Selected qubits in the order they were selected (may hold unselected ones while `orderStale`). */
  private order: number[] = [];
  private selected = new Set<number>();
  private orderStale = false;
  private selectionPending = false;
  onSelectionChange: () => void = () => {};
  /** Called after qubits are moved by dragging or a layout. */
  onPositionsChange: () => void = () => {};
  /**
   * A right click (or a long press on a node, on touch screens) that should
   * open a menu: the qubit under the pointer, or null on the background, and
   * the pointer position in client coordinates.
   */
  onContextMenu: (qubit: number | null, x: number, y: number) => void = () => {};
  private theme: Theme = cloneTheme(PRESETS[DEFAULT_PRESET].theme);

  constructor(
    container: HTMLElement,
    private session: () => RemoteSession,
  ) {
    this.cy = cytoscape({
      container,
      wheelSensitivity: 3,
      minZoom: 0.1,
      maxZoom: 10,
      boxSelectionEnabled: true,
      selectionType: "single",
      style: this.stylesheet(),

      // Experimental WebGL rendering
      webgl: true,
    });
    this.linkLayer = document.createElementNS(SVG_NS, "svg");
    this.linkLayer.setAttribute("class", "split-links");
    container.prepend(this.linkLayer);
    this.cy.on("viewport resize", () => this.scheduleLinks());
    this.cy.on("position", "node", () => this.scheduleLinks());
    this.enableMouseDragModes(container);
    this.enableLongPressBoxSelect(container);
    this.enableTooltips(container);
    this.cy.on("viewport resize", () => this.drawGrid(container));
    this.drawGrid(container);

    // Cytoscape fires one event per element, so a box over thousands of edges
    // would rebuild the status bar and side panel thousands of times. Keep the
    // order in a Set and report the change once, after the whole gesture.
    this.cy.on("select", QUBITS, (e) => {
      const q = Number(e.target.id());
      if (!this.selected.has(q)) {
        this.selected.add(q);
        this.compactOrder(); // drop unselected ones first, so q isn't listed twice
        this.order.push(q);
      }
      this.selectionChanged();
    });
    this.cy.on("unselect", QUBITS, (e) => {
      if (this.selected.delete(Number(e.target.id()))) this.orderStale = true;
      this.selectionChanged();
    });
    this.cy.on("select", "edge", (e) => {
      this.selectedEdgeIds.add(e.target.id());
      this.selectionChanged();
    });
    this.cy.on("unselect", "edge", (e) => {
      this.selectedEdgeIds.delete(e.target.id());
      this.selectionChanged();
    });
    this.cy.on("zoom", () => this.updateLabelVisibility());
    this.useGeometricHitTestForPresses(container);

    // A click on a group's box selects its qubits (Ctrl/⌘/Shift-click adds them).
    this.cy.on("tap", GROUPS, (e) => {
      const oe = e.originalEvent as MouseEvent | undefined;
      const add = !!oe && (oe.ctrlKey || oe.metaKey || oe.shiftKey);
      this.cy.batch(() => {
        if (!add) this.cy.$(":selected").unselect();
        (e.target as NodeSingular).children(QUBITS).select();
      });
    });
    // Dragging a group's box moves its qubits. Snapping moves them all by one
    // step, so the group keeps its shape.
    this.cy.on("dragfree", GROUPS, (e) => {
      const kids = (e.target as NodeSingular).children();
      if (this.snapToGrid && kids.length) {
        const p = kids[0].position();
        const dx = Math.round(p.x / GRID) * GRID - p.x;
        const dy = Math.round(p.y / GRID) * GRID - p.y;
        kids.forEach((k) => {
          k.position({ x: k.position().x + dx, y: k.position().y + dy });
        });
      }
      kids.forEach((k) => this.moved(k));
      this.onPositionsChange();
    });

    this.cy.on("tap", `${MARKERS}, edge.split-link`, (e) => this.onSplitClick(e.target.data("split") as number));

    this.cy.on("dragfree", `${QUBITS}, ${MARKERS}`, (e) => {
      const node: NodeSingular = e.target;
      // Moved with its group's box: the group handler stores it.
      const parent = node.parent().first() as NodeSingular;
      if (parent.nonempty() && parent.grabbed()) return;
      let pos = node.position();
      if (this.snapToGrid) {
        pos = { x: Math.round(pos.x / GRID) * GRID, y: Math.round(pos.y / GRID) * GRID };
        node.position(pos);
      }
      this.moved(node);
      this.onPositionsChange();
    });
  }

  /** Redraw the links with the next frame, as the canvas does. */
  private scheduleLinks() {
    if (this.linksPending || (!this.splitDrawn && !this.linkLayer.firstChild)) return;
    this.linksPending = true;
    requestAnimationFrame(() => {
      this.linksPending = false;
      this.drawLinks();
    });
  }

  /**
   * Draw the split view's dashed links in an SVG layer under the canvas:
   * Cytoscape's WebGL renderer draws every edge solid.
   */
  private drawLinks() {
    const links = this.splitDrawn ? this.cy.edges(".split-link") : null;
    if (!links?.length) {
      if (this.linkLayer.firstChild) this.linkLayer.replaceChildren();
      return;
    }
    const zoom = this.cy.zoom();
    const lines = this.linkLayer.children;
    while (lines.length > links.length) lines[lines.length - 1].remove();
    while (lines.length < links.length) this.linkLayer.append(document.createElementNS(SVG_NS, "line"));
    links.forEach((e, i) => {
      const a = e.source().renderedPosition();
      const b = e.target().renderedPosition();
      const set = (name: string, value: number | string) => lines[i].setAttribute(name, String(value));
      set("x1", a.x);
      set("y1", a.y);
      set("x2", b.x);
      set("y2", b.y);
      set("stroke", e.data("cutColor") as string);
      set("stroke-width", (e.hasClass("active") ? LINK_WIDTH_ACTIVE : LINK_WIDTH) * zoom);
      set("stroke-dasharray", LINK_DASH.map((x) => x * zoom).join(" "));
    });
  }

  /** Remember where a qubit was moved to: in the session, or only here while the split view places it. */
  private moved(node: NodeSingular) {
    const p = { ...node.position() };
    if (this.splitDrawn) this.splitAt.set((node.data("marker") as number | undefined) ?? Number(node.id()), p);
    else this.session().setPosition(Number(node.id()), p);
  }

  /** The decomposition the split view draws, or null while it draws the graph (also for one too large). */
  private get splitDrawn() {
    return (this.splitView && this.session().split) || null;
  }

  /**
   * Moves and scales the background grid with the camera, so its lines stay
   * on graph coordinates that are multiples of GRID. When zoomed far out, the
   * minor step is multiplied by 4 until lines are at least GRID_MIN_PX apart.
   */
  private drawGrid(container: HTMLElement) {
    const zoom = this.cy.zoom();
    const pan = this.cy.pan();
    let minor = GRID * zoom;
    while (minor < GRID_MIN_PX) minor *= GRID_MAJOR_EVERY;
    const major = minor * GRID_MAJOR_EVERY;
    const s = container.style;
    s.setProperty("--grid-minor", `${minor}px`);
    s.setProperty("--grid-major", `${major}px`);
    s.setProperty("--grid-x", `${pan.x}px`);
    s.setProperty("--grid-y", `${pan.y}px`);
  }

  /**
   * Mouse drags: left drag on the background box-selects (Shift adds to the
   * selection), right or middle drag pans the camera from anywhere, nodes
   * included. Touch gestures are untouched: one finger still pans.
   */
  private enableMouseDragModes(container: HTMLElement) {
    // Cytoscape box-selects a plain left drag when user panning is off. Turn it
    // off only while the left button is down, because wheel zoom and touch
    // panning both need it on.
    container.addEventListener(
      "mousedown",
      (e) => {
        if (e.button !== 0) return;
        this.cy.userPanningEnabled(false);
        const restore = () => {
          window.removeEventListener("mouseup", restore);
          setTimeout(() => this.cy.userPanningEnabled(true));
        };
        window.addEventListener("mouseup", restore);
      },
      true,
    );

    let panButton: number | null = null;
    let last = { x: 0, y: 0 };
    let down = { x: 0, y: 0 };
    // Becomes false once the pointer leaves the click slop: then it is a pan.
    let click = false;
    const move = (e: MouseEvent) => {
      e.stopPropagation();
      if (click && Math.hypot(e.clientX - down.x, e.clientY - down.y) <= CLICK_SLOP) return;
      if (click) last = { ...down };
      click = false;
      this.cy.panBy({ x: e.clientX - last.x, y: e.clientY - last.y });
      last = { x: e.clientX, y: e.clientY };
    };
    const stop = (e: MouseEvent) => {
      if (e.button !== panButton) return;
      e.stopPropagation();
      if (click && panButton === 2) this.onContextMenu(this.qubitAt(e.clientX, e.clientY), e.clientX, e.clientY);
      panButton = null;
      container.style.cursor = "";
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("mouseup", stop, true);
    };
    // Capture phase, so Cytoscape never sees the right/middle-button gesture;
    // preventDefault also stops the browser's middle-click autoscroll.
    container.addEventListener(
      "mousedown",
      (e) => {
        if ((e.button !== 1 && e.button !== 2) || panButton !== null) return;
        e.preventDefault();
        e.stopPropagation();
        panButton = e.button;
        last = { x: e.clientX, y: e.clientY };
        down = { ...last };
        click = true;
        container.style.cursor = "grabbing";
        window.addEventListener("mousemove", move, true);
        window.addEventListener("mouseup", stop, true);
      },
      true,
    );
    container.addEventListener("auxclick", (e) => e.preventDefault());
    container.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  /** The topmost qubit drawn under a point in client coordinates, or null. */
  qubitAt(clientX: number, clientY: number): number | null {
    const r = this.cy.container()!.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    const hits = this.cy.nodes(QUBITS).filter((n) => {
      const b = n.renderedBoundingBox({ includeLabels: false, includeOverlays: false });
      return x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2;
    });
    return hits.length ? Number(hits[hits.length - 1].id()) : null;
  }

  /** Client coordinates of a qubit's centre (to open a menu from the keyboard). */
  clientPosition(qubit: number): { x: number; y: number } | null {
    const n = this.cy.getElementById(String(qubit));
    if (n.empty()) return null;
    const r = this.cy.container()!.getBoundingClientRect();
    const p = n.renderedPosition();
    return { x: r.left + p.x, y: r.top + p.y };
  }

  /** Hovering a node shows its VOP (and style), which a style can hide. */
  private enableTooltips(container: HTMLElement) {
    this.cy.on("mouseover", QUBITS, (e) => {
      const d = e.target.data() as NodeData;
      const parts = [`Qubit ${e.target.id()}`, `VOP ${d.vop}`];
      if (d.styleName) parts.push(`style ${d.styleName}${d.fixedFill ? " (fixed colour, ignores VOP)" : ""}`);
      container.title = parts.join(" · ");
    });
    this.cy.on("mouseout", QUBITS, () => (container.title = ""));
    // The dashed links are no gates, so say what they are.
    const links = `${MARKERS}, edge.split-link`;
    this.cy.on("mouseover", links, (e) => {
      container.title = `${e.target.isNode() ? `Marker ${e.target.data("label")}` : "Not an edge"}: the split ${e.target.data("tooltip")}`;
    });
    this.cy.on("mouseout", links, () => (container.title = ""));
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

    // Long press on a node: open the node menu instead.
    let holdNode: number | null = null;
    let holdClient = { x: 0, y: 0 };

    // Tell Cytoscape the touch is over, so it neither pans nor taps. Its
    // touchcancel handler leaves the grey "active background" circle drawn
    // under the finger, and the real touchend never reaches it, so clear that too.
    const releaseCytoscape = () => {
      window.dispatchEvent(new Event("touchcancel"));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const r = (this.cy as any).renderer?.();
      if (r?.data?.bgActivePosistion) {
        r.data.bgActivePosistion = undefined; // sic: Cytoscape's spelling
        r.redrawHint("select", true);
        r.redraw();
      }
    };

    const begin = () => {
      timer = undefined;
      if (!start) return;
      if (holdNode !== null) {
        releaseCytoscape();
        navigator.vibrate?.(20);
        const q = holdNode;
        holdNode = null;
        start = null;
        this.onContextMenu(q, holdClient.x, holdClient.y);
        return;
      }
      releaseCytoscape();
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
        const node = this.qubitAt(e.touches[0].clientX, e.touches[0].clientY);
        holdNode = null;
        if (node !== null) {
          // Long-press-drag on a node still moves it. Holding still opens its menu.
          holdNode = node;
          holdClient = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        }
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

  /** Add the nodes inside a rendered-coordinate box to the selection (edges are left out, as with a mouse box). */
  private selectInBox(a: { x: number; y: number }, b: { x: number; y: number }) {
    const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x);
    const y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
    const nodes = this.cy.nodes(QUBITS).filter((n) => {
      const bb = n.renderedBoundingBox();
      return bb.x1 <= x2 && bb.x2 >= x1 && bb.y1 <= y2 && bb.y2 >= y1;
    });
    nodes.select();
  }

  /**
   * Edge colour: the theme's, or blue (a Hadamard edge) for ZX colours in the
   * stabilizer graph. Plain wires (class "plain") use the node outline colour, like the black wires of ZX.
   */
  private get edgeColor(): string {
    return this.zxColors && this.nodeStyle === "stabilizer" ? ZX_COLORS.edge : this.theme.edge;
  }

  private stylesheet(): cytoscape.StylesheetStyle[] {
    const t = this.theme;
    return [
      {
        selector: QUBITS,
        style: {
          "background-color": "data(color)",
          shape: "data(cyShape)" as unknown as cytoscape.Css.NodeShape,
          "shape-polygon-points": "data(cyPoints)",
          "border-width": "data(borderWidth)" as unknown as number,
          "border-style": "data(borderStyle)" as unknown as cytoscape.Css.LineStyle,
          "border-color": t.border,
          label: "data(label)",
          "text-wrap": "wrap",
          "text-valign": "center",
          "text-halign": "center",
          "font-size": 11,
          "font-family": "SFMono-Regular, Menlo, Consolas, monospace",
          color: "data(textColor)",
          width: NODE_SIZE,
          height: NODE_SIZE,
          // A drag box picks up any node it touches, not only nodes fully inside it.
          "box-selection": "overlap",
        },
      },
      {
        selector: `${QUBITS}.nolabel`,
        style: { label: "" },
      },
      {
        selector: `${QUBITS}.heat`,
        style: {
          "underlay-color": "data(heatColor)",
          "underlay-opacity": "data(heatOpacity)" as unknown as number,
          "underlay-padding": 6,
          "underlay-shape": "ellipse",
        } as cytoscape.Css.Node,
      },
      {
        selector: `${QUBITS}.noisy`,
        // An underlay draws a halo behind the node, clear of the border the selection uses.
        style: { "underlay-color": NOISE_COLORS.error, "underlay-padding": 5, "underlay-opacity": 0.85, "underlay-shape": "ellipse" },
      },
      ...(["X", "Y", "Z", "T"] as const).map((p) => ({
        selector: `${QUBITS}.pauli-${p}`,
        style: { "underlay-color": PAULI_COLORS[p], "underlay-padding": 6, "underlay-opacity": 0.55, "underlay-shape": "ellipse" } as cytoscape.Css.Node,
      })),
      {
        selector: `${QUBITS}.cut-side`,
        style: { "underlay-color": "data(cutColor)", "underlay-padding": 6, "underlay-opacity": 0.35, "underlay-shape": "ellipse" },
      },
      {
        selector: `${QUBITS}.code-input`,
        // A thick double border in the selection colour (the WebGL renderer draws no outlines).
        style: { "border-width": 7, "border-style": "double", "border-color": t.selection },
      },
      {
        selector: `${QUBITS}.lost`,
        style: { "background-opacity": 0.2, "border-width": 2, "border-style": "dashed", "border-color": NOISE_COLORS.lost, "text-opacity": 0.5 },
      },
      {
        selector: `${QUBITS}:selected`,
        style: { "border-width": "data(selectedWidth)" as unknown as number, "border-color": t.selection, "overlay-opacity": 0 },
      },
      {
        selector: GROUPS,
        style: {
          shape: "round-rectangle",
          "background-color": "data(color)",
          "background-opacity": 0.08,
          "border-color": "data(color)",
          "border-width": 1.5,
          // Solid on purpose: the WebGL renderer draws a dashed border from a texture of the whole
          // box, which is scaled down (blurry) once the group outgrows the texture atlas row.
          // Solid borders are drawn as vector shapes, so they stay sharp at any size.
          "border-style": "solid",
          "border-opacity": 0.7,
          padding: `${GROUP_PAD}px`,
          label: "data(label)",
          "text-valign": "top",
          "text-halign": "center",
          "text-margin-y": -3,
          "font-size": 12,
          "font-family": "system-ui, sans-serif",
          color: "data(color)",
          "min-zoomed-font-size": 6,
        },
      },
      {
        selector: "edge",
        style: {
          width: 2.5,
          "line-color": this.edgeColor,
          "curve-style": this.large ? "haystack" : "straight",
          "haystack-radius": 0,
          // A drag box selects qubits only. Restyling thousands of edges made it
          // slow, and box-selected edges were never used: edge operations act on
          // selected edges only when no qubit is selected. A click still selects an edge.
          "box-selection": "none",
        },
      },
      {
        selector: "edge.plain",
        style: { "line-color": t.border },
      },
      {
        selector: "edge.cut",
        style: { "line-color": "data(cutColor)", width: 4 },
      },
      {
        selector: MARKERS,
        style: {
          shape: "rectangle",
          width: NODE_SIZE * 0.85,
          height: NODE_SIZE * 0.85,
          "background-color": MARKER_COLOR,
          "border-width": 1.5,
          "border-color": t.border,
          label: "data(label)",
          "text-valign": "center",
          "text-halign": "center",
          "font-size": 11,
          "font-family": "SFMono-Regular, Menlo, Consolas, monospace",
          color: textColorOn(MARKER_COLOR),
        },
      },
      {
        selector: `${GROUPS}[?split]`,
        style: { padding: `${BOX_PAD}px`, "text-valign": "bottom", "text-margin-y": 3 },
      },
      {
        selector: "edge.split-link",
        // Invisible on screen, where it only takes clicks: see drawLinks.
        style: { "line-color": "data(cutColor)", "line-style": "dashed", "line-dash-pattern": LINK_DASH, width: LINK_WIDTH, "line-opacity": 0 },
      },
      {
        selector: "edge.split-link.active",
        style: { width: LINK_WIDTH_ACTIVE },
      },
      {
        selector: "edge.split-link.export",
        style: { "line-opacity": 1 },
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
      this.cy.nodes(QUBITS).forEach((n) => {
        n.data(this.paint(Number(n.id()), n.data()));
      });
    });
  }

  /** Fill, label colour and label of a node. */
  private paint(i: number, d: NodeData) {
    const color =
      d.fixedFill ??
      (d.hollow === undefined
        ? (this.theme.vop[d.vop] ?? "#cccccc")
        : this.zxColors
          ? d.hollow
            ? ZX_COLORS.x
            : ZX_COLORS.z
          : stabilizerColors(this.theme)[d.hollow ? "hollow" : "solid"]);
    const outline = d.outline ?? "solid";
    const borderWidth = outlineWidth(outline);
    return {
      color,
      textColor: textColorOn(color),
      label: this.label(i, d),
      cyShape: cytoscapeShape(d.shape ?? "ellipse").shape,
      cyPoints: cytoscapeShape(d.shape ?? "ellipse").points,
      borderStyle: outline === "none" ? "solid" : outline,
      borderWidth,
      selectedWidth: Math.max(4, borderWidth),
    };
  }

  get selectedQubits(): number[] {
    this.compactOrder();
    return [...this.order];
  }

  private compactOrder() {
    if (!this.orderStale) return;
    this.order = this.order.filter((q) => this.selected.has(q));
    this.orderStale = false;
  }

  /** Calls onSelectionChange once for a burst of select/unselect events. */
  private selectionChanged() {
    if (this.selectionPending) return;
    this.selectionPending = true;
    queueMicrotask(() => {
      this.selectionPending = false;
      this.onSelectionChange();
    });
  }

  /**
   * With WebGL on, Cytoscape finds the element under the pointer by reading an
   * offscreen "picking" image. That image sometimes comes out without a node
   * (most often right after a box select), so a click on the node lands on the
   * background and clears the selection instead. For presses and releases, use
   * Cytoscape's geometric hit test, which is always right; it costs a few
   * milliseconds on thousands of edges, so hovering keeps the fast WebGL one.
   */
  private useGeometricHitTestForPresses(container: HTMLElement) {
    type Find = (x: number, y: number, interactiveOnly: boolean, isTouch: boolean) => unknown[];
    const r = (this.cy as unknown as { renderer(): { findNearestElements: Find } }).renderer();
    if (!Object.hasOwn(r, "findNearestElements")) return; // not WebGL: already geometric
    const webgl = r.findNearestElements;
    const geometric = (Object.getPrototypeOf(r) as { findNearestElements: Find }).findNearestElements;
    let pressing = false;
    r.findNearestElements = function (...args) {
      return (pressing ? geometric : webgl).apply(this, args);
    };
    // Capture runs before Cytoscape's own handlers; clear the flag once they're done.
    for (const type of ["mousedown", "mouseup", "touchstart", "touchend"]) {
      const target = type.endsWith("up") || type.endsWith("end") ? window : container; // as Cytoscape binds them
      target.addEventListener(
        type,
        () => {
          pressing = true;
          setTimeout(() => (pressing = false));
        },
        true,
      );
    }
  }

  /** Edges with both ends selected, plus any edge selected on its own (loops left out). */
  get edgesInSelection(): number {
    // Walk the selected qubits' neighbours rather than every edge.
    let n = 0;
    for (const q of this.selected) for (const v of this.drawnAdj[q] ?? []) if (v > q && this.selected.has(v)) n++;
    for (const [u, v] of this.selectedEdges) if (u !== v && !(this.selected.has(u) && this.selected.has(v))) n++;
    return n;
  }

  get selectedEdges(): [number, number][] {
    return [...this.selectedEdgeIds].flatMap((id) => {
      const e = this.cy.getElementById(id);
      return e.nonempty() && e.isEdge() ? [[Number(e.source().id()), Number(e.target().id())] as [number, number]] : [];
    });
  }

  /** In a large graph, hide node labels while zoomed out too far to read them. */
  private updateLabelVisibility() {
    const hidden = this.large && this.cy.zoom() < LABEL_MIN_ZOOM;
    if (hidden === this.labelsHidden) return;
    this.labelsHidden = hidden;
    // A class on the nodes restyles only them, not every edge as cy.style() would.
    this.cy.batch(() => {
      if (hidden) this.cy.nodes(QUBITS).addClass("nolabel");
      else this.cy.nodes(QUBITS).removeClass("nolabel");
    });
  }

  /** Mark the code's input and a Pauli operator to highlight (see `marks`). Takes effect at the next render. */
  setMarks(input: number | null, paulis: Map<number, PauliMark> = new Map(), lost: Set<number> = new Set()) {
    this.marks = { input, paulis, lost };
  }

  /** Mark a cut of the graph (null clears; see `cut`). Takes effect at the next render. */
  setCut(cut: { side: Set<number>; color: string } | null) {
    this.cut = cut;
  }

  /** Shade qubits by a circuit's noise channels (null clears). Takes effect at the next render. */
  setHeat(heat: Map<number, { color: string; opacity: number }> | null) {
    this.heat = heat ?? new Map();
  }

  /** Mark lost qubits and the Pauli frame of a circuit shot (null clears). Takes effect at the next render. */
  setNoise(noise: { lost: number[]; frame: string } | null) {
    this.noise = noise && (noise.lost.length || /[XYZ]/.test(noise.frame)) ? { lost: new Set(noise.lost), frame: noise.frame } : null;
  }

  /** Redraw from the session. `keep` is the selection to restore (in order). */
  render(keep: number[] = []) {
    const s = this.session();
    const vops = s.state.vertexOperators;
    const firstDraw = this.cy.nodes(QUBITS).length === 0;

    let nodes: NodeData[] = vops.map((vop) => ({ vop }));
    let edges = s.state.edges();
    let loops: number[] = [];
    let edgesSelectable = true;
    this.rewrites = [];
    if (this.nodeStyle === "stabilizer") {
      // Computed with the state in the simulator's worker; null if it could not be drawn.
      const g = s.drawing;
      if (g) {
        nodes = g.nodes.map((n, i) => ({ vop: vops[i], ...n }));
        edges = g.edges;
        // With phases shown (always in ZX mode), a loop (S) and a sign (Z) are written as a phase instead.
        loops = this.phases ? [] : g.nodes.flatMap((n, i) => (n.loop ? [i] : []));
        this.rewrites = g.rewrites;
        // Edges drawn after a rewrite are not the stored graph's, so editing them would be misleading.
        edgesSelectable = g.rewrites.length === 0;
      } else this.rewrites = null;
    }

    nodes = nodes.map((d, i) => this.custom(d, i, s.styleById(s.styleOf[i]), s.labelOf[i]));
    const zx = this.zxColors && this.nodeStyle === "stabilizer";
    const plainWire = (a: NodeData, b: NodeData) => zx && a.hollow !== undefined && b.hollow !== undefined && a.hollow !== b.hollow;

    // A large graph draws more cheaply (see LARGE_GRAPH). Its node labels hide
    // while zoomed out; one that replaces a small graph is about to be fitted,
    // which zooms out, so its labels start hidden rather than being restyled twice.
    const large = s.groups.length + nodes.length + edges.length + loops.length > LARGE_GRAPH;
    this.labelsHidden = large && (!this.large || this.cy.zoom() < LABEL_MIN_ZOOM);

    // Only what changed is touched: on a large graph, rebuilding every element
    // costs most of a second on the page's thread even when one VOP changed.
    // The split view has its own boxes, and a qubit can only be in one.
    const split = this.splitDrawn;
    const boxOf = new Map(split?.nodes.flatMap((x, i) => x.vertices.map((v) => [v, splitBoxId(i)] as [number, string])));
    const relaid = !!split && this.layoutSplit(false);
    const groupSpecs: Spec[] = split
      ? split.nodes.map((x, i) => ({ id: splitBoxId(i), data: { label: caption(x, split.numQubits), color: SPLIT_BOX_COLOR, split: 1 } }))
      : s.groups.map((g) => ({
          id: groupNodeId(g.id),
          data: { label: g.name, color: g.color },
        }));
    const markColor = this.cut?.color ?? "#000000";
    const nodeSpecs: Spec[] = nodes.map((d, i) => ({
      id: String(i),
      data: { ...d, ...this.paint(i, d), heatColor: this.heat.get(i)?.color ?? "#000000", heatOpacity: this.heat.get(i)?.opacity ?? 0, cutColor: markColor },
      parent: split ? boxOf.get(i)! : s.groupOf[i] ? groupNodeId(s.groupOf[i]!) : null,
      classes: [
        d.hollow === undefined ? "" : "stabilizer",
        this.labelsHidden ? "nolabel" : "",
        s.markOf[i] === "lost" || this.noise?.lost.has(i) || this.marks.lost.has(i) ? "lost" : "",
        this.heat.has(i) ? "heat" : "",
        s.markOf[i] === "noisy" || s.markOf[i] === "flipped" || (this.noise?.frame[i] ?? "I") !== "I" ? "noisy" : "",
        this.cut?.side.has(i) ? "cut-side" : "",
        this.marks.input === i ? "code-input" : "",
        this.marks.paulis.has(i) ? `pauli-${this.marks.paulis.get(i)}` : "",
      ]
        .filter(Boolean)
        .join(" "),
      position: split ? this.splitAt.get(i)! : s.positions[i],
    }));
    split?.markerPairs.forEach((pair, k) => {
      for (const v of pair)
        nodeSpecs.push({
          id: markerId(v),
          data: { marker: v, split: k, label: String(v), tooltip: splitText(split, k) },
          parent: boxOf.get(v)!,
          classes: "",
          position: this.splitAt.get(v)!,
          selectable: false,
        });
    });
    // In the split view, an edge that crosses a split is drawn as edges to markers.
    const inBox = split ? edges.filter(([u, v]) => boxOf.get(u) === boxOf.get(v)) : edges;
    const end = (v: number) => (v < vops.length ? String(v) : markerId(v));
    const markerLine = (a: number, b: number, classes: string, data: Record<string, unknown>): Spec => ({
      id: `m${a}-${b}`,
      source: end(a),
      target: end(b),
      data,
      classes,
      selectable: false,
    });
    const edgeSpecs: Spec[] = [
      ...inBox.map(([u, v]) => ({
        id: `e${u}-${v}`,
        source: String(u),
        target: String(v),
        // In ZX colours, an edge between a green and a red spider is a plain wire:
        // the colour change that makes a hollow node an X spider cancels the edge's H.
        data: { cutColor: markColor },
        classes: [plainWire(nodes[u], nodes[v]) ? "plain" : "", this.cut && this.cut.side.has(u) !== this.cut.side.has(v) ? "cut" : ""].filter(Boolean).join(" "),
        selectable: edgesSelectable,
      })),
      ...loops.map((i) => ({ id: `l${i}`, source: String(i), target: String(i), data: { cutColor: markColor }, classes: "loop", selectable: false })),
      ...(split
        ? [
            ...split.nodes.flatMap((x) => x.edges.filter(([, b]) => b >= vops.length).map(([a, b]) => markerLine(a, b, "marker-edge", { cutColor: markColor }))),
            ...split.markerPairs.map(([a, b], k) =>
              markerLine(a, b, k === this.activeSplit ? "split-link active" : "split-link", { cutColor: cutColor(k), split: k, tooltip: splitText(split, k) }),
            ),
          ]
        : []),
    ];

    this.drawnAdj = Array.from({ length: vops.length }, () => []);
    for (const [u, v] of edges) {
      this.drawnAdj[u]?.push(v);
      this.drawnAdj[v]?.push(u);
    }
    // Switching between the small and large stylesheet restyles every element,
    // so do it while the fewest are drawn: before adding a large graph, after
    // removing one.
    const restyle = () => {
      this.large = large;
      this.cy.style(this.stylesheet());
    };
    if (large && !this.large) restyle();

    const want = keep.filter((q) => q < vops.length);
    this.cy.batch(() => {
      this.syncElements(groupSpecs, nodeSpecs, edgeSpecs);
      if (!large && this.large) restyle();
      // Removed edges fire no unselect event.
      for (const id of this.selectedEdgeIds) if (this.cy.getElementById(id).empty()) this.selectedEdgeIds.delete(id);
      // Restore the selection in `keep`'s order, selecting only what isn't already.
      const wanted = new Set(want.map(String));
      this.cy.$(":selected").forEach((e) => {
        if (!wanted.has(e.id())) e.unselect();
      });
      this.order = [...want];
      this.selected = new Set(want);
      this.orderStale = false;
      for (const q of want) {
        const n = this.cy.getElementById(String(q));
        if (!n.selected()) n.select();
      }
    });
    if (vops.length && (firstDraw || relaid)) this.fit();
    this.scheduleLinks();
    this.onSelectionChange();
  }

  /** Lay out the split view, unless it already shows this decomposition (or `again`). Returns whether it did. */
  private layoutSplit(again: boolean): boolean {
    const d = this.splitDrawn;
    if (!d) return false;
    const key = JSON.stringify([d.numQubits, d.nodes]);
    if (!again && key === this.splitKey) return false;
    this.splitKey = key;
    this.splitAt = splitLayout(d, this.session().positions, this.cy.width() / Math.max(1, this.cy.height())).at;
    return true;
  }

  /** Draw the graph, or its split decomposition (see `splitView`), from the next render on. */
  setSplitView(on: boolean) {
    this.splitView = on;
    this.splitKey = "";
  }

  /**
   * Make the graph's elements match the specs: add what is new, remove what
   * is gone, and update data, parent, classes, position and selectability
   * only where they differ.
   */
  private syncElements(groups: Spec[], nodes: Spec[], edges: Spec[]) {
    const cy = this.cy;
    const ids = new Set([...groups, ...nodes, ...edges].map((x) => x.id));
    const adds: ElementDefinition[] = [];
    const node = (x: Spec): ElementDefinition => ({
      group: "nodes",
      data: { id: x.id, ...x.data, ...(x.parent ? { parent: x.parent } : {}) },
      classes: x.classes,
      position: x.position && { ...x.position },
      selectable: x.selectable,
    });

    // Group boxes first, so qubits can move into new ones.
    for (const x of groups) {
      const e = cy.getElementById(x.id);
      if (e.empty()) adds.push({ ...node(x), selectable: false });
      else updateData(e, x.data!);
    }
    cy.add(adds.splice(0));

    for (const x of nodes) {
      let e = cy.getElementById(x.id) as NodeSingular;
      if (e.empty()) {
        adds.push(node(x));
        continue;
      }
      const parent = (e.data("parent") as string | undefined) ?? null;
      if (parent !== x.parent) e = e.move({ parent: x.parent ?? null }) as unknown as NodeSingular;
      updateData(e, x.data!);
      if (classesOf(e) !== x.classes) e.classes(x.classes!);
      const p = e.position();
      if (p.x !== x.position!.x || p.y !== x.position!.y) e.position({ ...x.position! });
    }
    // Qubits have left any group box that is gone, so removing it takes nothing else.
    cy.elements().filter((e) => !ids.has(e.id())).remove();
    cy.add(adds.splice(0));

    for (const x of edges) {
      const e = cy.getElementById(x.id);
      if (e.empty()) {
        adds.push({ group: "edges", data: { id: x.id, source: x.source!, target: x.target!, ...x.data }, classes: x.classes, selectable: x.selectable });
        continue;
      }
      // Only a cut edge and a split view's link read their data, so leave the others' alone: there can be very many.
      if (this.cut || x.data!.split !== undefined)
        for (const [k, v] of Object.entries(x.data!)) if (e.data(k) !== v) e.data(k, v);
      if (classesOf(e) !== x.classes) e.classes(x.classes!);
      if (e.selectable() !== x.selectable) {
        if (x.selectable) e.selectify();
        else e.unselectify();
      }
    }
    cy.add(adds);
  }

  /** A node's role channels: its style, then its own label on top. */
  private custom(d: NodeData, i: number, style: QubitStyle | undefined, own: string | null): NodeData {
    const template = own ?? (style?.label || null);
    return {
      ...d,
      shape: style?.shape,
      outline: style?.outline,
      fixedFill: style?.fill ?? undefined,
      styleName: style?.name,
      text: template === null ? undefined : expandLabel(template, i),
    };
  }

  private label(i: number, d: NodeData): string {
    const mode = !this.forceIndex ? this.labelMode : this.labelMode === "none" ? "index" : this.labelMode === "vop" ? "both" : this.labelMode;
    if (d.hollow !== undefined) {
      // Stabilizer graph: the sign is part of the drawing, so it stays whatever
      // the label mode, under the qubit's label if it has one.
      const sign = this.phases ? zxPhase(d) : d.negative ? "−" : "";
      const index = mode === "index" || mode === "both" ? String(i) : "";
      const top = [index, d.text ?? ""].filter(Boolean).join(" ");
      return [top, sign].filter(Boolean).join("\n");
    }
    if (d.text !== undefined) {
      // A qubit's label replaces the VOP name; "Both" keeps index and VOP below it.
      if (mode === "vop") return d.text;
      if (mode === "both") return `${d.text}\n${i} ${d.vop}`;
    }
    switch (mode) {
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
    this.cy.nodes(QUBITS).forEach((n) => {
      n.data("label", this.label(Number(n.id()), n.data()));
    });
  }

  selectAll() {
    this.cy.nodes(QUBITS).select();
  }

  clearSelection() {
    this.cy.$(":selected").unselect();
  }

  /** Where qubit i is drawn, in pixels from the canvas's top left, with its drawn radius; null if it isn't drawn. */
  nodeAnchor(i: number): { x: number; y: number; r: number } | null {
    const n = this.cy.getElementById(String(i));
    if (n.empty()) return null;
    const p = n.renderedPosition();
    return { x: p.x, y: p.y, r: n.renderedOuterHeight() / 2 };
  }

  /** Call `f` whenever the drawing moves on screen: pan, zoom, resize or a dragged node. */
  onViewChange(f: () => void) {
    this.cy.on("viewport resize", f);
    this.cy.on("position", QUBITS, f);
  }

  fit() {
    this.cy.fit(undefined, 40);
    if (this.cy.zoom() > 2) {
      this.cy.zoom(2);
      this.cy.center();
    }
  }

  /**
   * Lay the graph out one grid cell between neighbours (see layouts.ts),
   * store the positions and fit the view. Uses the state's own edges, not
   * the redrawn ones of the stabilizer graph.
   */
  runLayout(name: LayoutName): void {
    const s = this.session();
    const snap = (v: number) => (this.snapToGrid ? Math.round(v / GRID) * GRID : v);
    layout(name, s.state.adjacencyList).forEach((p, i) => {
      const pos = { x: snap(p.x), y: snap(p.y) };
      s.setPosition(i, pos);
      if (!this.splitDrawn) this.cy.getElementById(String(i)).position(pos);
    });
    // The split view's boxes take their shape from the new layout.
    if (this.layoutSplit(true))
      for (const [v, p] of this.splitAt) this.cy.getElementById(v < s.state.numNodes ? String(v) : markerId(v)).position({ ...p });
    this.fit();
    this.onPositionsChange();
  }

  png(): string {
    const links = this.cy.edges(".split-link");
    links.addClass("export");
    try {
      return this.cy.png({ full: true, scale: 2, bg: this.theme.background });
    } finally {
      links.removeClass("export");
    }
  }

  /** Standalone SVG of the current drawing, with a legend of the styles in use. */
  svg(): string {
    const nodes = this.cy.nodes(QUBITS);
    if (nodes.length === 0) return `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`;
    const r = NODE_SIZE / 2;
    const groupBoxes = this.cy.nodes(GROUPS);
    // Room above a group's box for its name.
    const GROUP_LABEL = 16;
    const bb = this.cy.nodes().boundingBox({ includeLabels: false });
    if (this.splitDrawn) bb.y2 += GROUP_LABEL;
    else if (groupBoxes.nonempty()) bb.y1 -= GROUP_LABEL;
    bb.h = bb.y2 - bb.y1;
    const pad = 20;
    const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    const pos = (id: string): Position => this.cy.getElementById(id).position();
    const lines = this.cy
      .edges(":simple")
      .map((e) => {
        const a = pos(e.source().id());
        const b = pos(e.target().id());
        const style = e.hasClass("plain")
          ? ` stroke="${this.theme.border}"`
          : e.hasClass("split-link")
            ? ` stroke="${e.data("cutColor")}" stroke-width="2" stroke-dasharray="7 5"`
            : "";
        return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"${style}/>`;
      })
      .join("\n    ");
    const loops = this.cy
      .edges(".loop")
      .map((e) => {
        const p = e.source().position();
        return `<circle cx="${p.x}" cy="${p.y - r - 7}" r="11" fill="none"/>`;
      })
      .join("\n    ");
    const text = (x: number, y: number, label: string, fill: string) => {
      const spans = label
        .split("\n")
        .map((t, i, all) => `<tspan x="${x}" dy="${i === 0 ? (1 - all.length) * 0.6 + 0.35 : 1.2}em">${esc(t)}</tspan>`)
        .join("");
      return `<text x="${x}" y="${y}" fill="${fill}">${spans}</text>`;
    };
    const groupsSvg = groupBoxes
      .map((g) => {
        const b = g.boundingBox({ includeLabels: false, includeOverlays: false });
        const c = String(g.data("color"));
        const inset = 0.75;
        return `<rect x="${b.x1 + inset}" y="${b.y1 + inset}" width="${b.w - 2 * inset}" height="${b.h - 2 * inset}" rx="6" fill="${c}" fill-opacity="0.08" stroke="${c}" stroke-opacity="0.7" stroke-width="1.5"/><text x="${(b.x1 + b.x2) / 2}" y="${g.data("split") ? b.y2 + 14 : b.y1 - 6}" fill="${c}" font-family="system-ui, sans-serif" font-size="12" text-anchor="middle">${esc(String(g.data("label")))}</text>`;
      })
      .join("\n    ");
    const shapes = nodes
      .map((n) => {
        const p = n.position();
        const d = n.data();
        const body = svgOutline(d.shape ?? "ellipse", d.outline ?? "solid", p.x, p.y, r, this.theme.border, d.color);
        return body + text(p.x, p.y, String(d.label ?? ""), d.textColor);
      })
      .join("\n    ");

    const markers = this.cy
      .nodes(MARKERS)
      .map((n) => {
        const p = n.position();
        const a = NODE_SIZE * 0.85;
        return `<rect x="${p.x - a / 2}" y="${p.y - a / 2}" width="${a}" height="${a}" fill="${MARKER_COLOR}" stroke="${this.theme.border}" stroke-width="1.5"/>${text(p.x, p.y, String(n.data("label")), textColorOn(MARKER_COLOR))}`;
      })
      .join("\n    ");

    // Legend: one row per style that some qubit has, to the right of the graph.
    const used = new Map<string, QubitStyle>();
    {
      const s = this.session();
      for (const st of s.styles) if (s.styleOf.includes(st.id)) used.set(st.id, st);
    }
    const ROW = 30;
    const lx = bb.x2 + pad + 10;
    const legendW = used.size ? 40 + 8 * Math.max(...[...used.values()].map((st) => st.name.length)) : 0;
    const legend = [...used.values()]
      .map((st, k) => {
        const y = bb.y1 + k * ROW + 10;
        const fill = st.fill ?? this.theme.background;
        const sw = svgOutline(st.shape, st.outline, lx + 10, y, 10, this.theme.border, fill);
        const note = st.fill ? "" : ` <tspan fill-opacity="0.6">(VOP colour)</tspan>`;
        return `${sw}<text x="${lx + 28}" y="${y}" dy="0.35em" text-anchor="start" stroke="none" fill="${textColorOn(this.theme.background)}">${esc(st.name)}${note}</text>`;
      })
      .join("\n    ");

    const x0 = bb.x1 - pad;
    const y0 = bb.y1 - pad;
    const w = bb.w + 2 * pad + (used.size ? legendW + 90 : 0);
    const h = Math.max(bb.h, used.size * ROW) + 2 * pad;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${w} ${h}" width="${w}" height="${h}">
  <rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="${this.theme.background}"/>${groupsSvg ? `\n  <g>\n    ${groupsSvg}\n  </g>` : ""}
  <g stroke="${this.edgeColor}" stroke-width="2.5">
    ${lines}
    ${loops}
  </g>
  <g font-family="Menlo, Consolas, monospace" font-size="11" text-anchor="middle">
    ${shapes}${markers ? `\n    ${markers}` : ""}
  </g>${legend ? `\n  <g font-family="Menlo, Consolas, monospace" font-size="12">\n    ${legend}\n  </g>` : ""}
</svg>
`;
  }
}
