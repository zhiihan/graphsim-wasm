# graphsim-wasm

A graph-state (MBQC) simulator that runs entirely in the browser. The
[GraphSim](https://github.com/zhiihan/GraphSim) C++ simulator (Anders and
Briegel, [quant-ph/0504117](https://arxiv.org/abs/quant-ph/0504117)) is
compiled to WebAssembly, and the app is TypeScript, so there is no server.

This is the successor of the 2D app in
[ClusterSim](https://github.com/zhiihan/ClusterSim), which is built with Dash
and Python and will be deprecated.

## Features

- **Desktop-style layout**: File, Edit, View, Apply, Rewrite and Help menus at
  the top left, the operations toolbar below them, and a docked side panel on the
  right (State, Notation, Styles and Groups tabs) that you can resize by dragging its
  edge, or hide with View > Side panel (Ctrl+Shift+P). The × on a tab closes it;
  the + beside the tabs, or the View menu, brings it back. The menus are split by
  what you want to do: *Apply* changes the state (every gate, measurement and
  fusion with its shortcut, local complementation, qubits and edges),
  *Rewrite* keeps the state and shows it another way (reduced and canonical
  forms, LC and pivot rewrites, stabilizer or VOP mode, ZX mode, phases), and *View*
  is the interface (panels, labels, layout, zoom). The move log, script loader
  and help open as dialogs from the menus.
- **Two ways to show a state** (Notation tab or the Rewrite menu):
  - *VOP mode* (coloured by vertex operator): each qubit is filled with the colour of its
    vertex operator (VOP). VOP names follow S. Anders, *Classical Simulation of
    Quantum Systems*, PhD thesis, University of Innsbruck (2007), Section 2.2
    and Table 2.1.
  - *Stabilizer mode* (stabilizer graph): the notation of Elliott, Eastin and Caves
    ([quant-ph/0703278](https://arxiv.org/abs/quant-ph/0703278)), where a
    hollow node is H, a loop is S and a minus sign is Z. VOPs with permutation
    D or F have no such drawing, so the graph is redrawn with local
    complementations (same state, different edges).
    By default it is drawn in *ZX mode* (Notation tab or Rewrite menu), as a
    ZX diagram of the same thing: solid nodes are green Z spiders, hollow
    nodes red X spiders (the colours suggested at
    [zxcalculus.com](https://zxcalculus.com/accessibility.html)), a loop (S)
    is the phase π/2 and a minus sign (Z) π, so a node with both shows 3π/2.
    Edges between spiders of the same colour are blue Hadamard edges, and
    edges between a green and a red spider are plain wires: the colour change
    that turns a hollow node into an X spider cancels the H on those edges.
    With ZX mode off it is the Elliott–Eastin–Caves drawing in two of the
    palette's own VOP colours (solid nodes IA, pastel blue, hollow nodes YC,
    pastel yellow in the default palette), with loops and minus signs, or with
    *Show phases* the same phases as ZX mode in place of loops and signs (ZX
    mode always shows phases).
    While the stabilizer graph is shown, Add qubit and the edge tools edit
    the graph as drawn: every node keeps its loop, sign and colour (the edge
    is a CZ conjugated by the two nodes' decorations, which is what goes in
    the move log), and afterwards GraphSim stores that drawn graph, so the
    two agree. In the VOP drawing they edit GraphSim's stored graph.
- **State tab**: lists every qubit the way the graph is drawn. In VOP mode that
  is its vertex operator, in stabilizer mode its node (solid or hollow, minus,
  loop; or its phase with *Show phases*), and in ZX mode its spider and phase.
  The neighbours and stabilizer generators are those of the graph as drawn, so
  after local complementations they can differ from the stored graph's; they
  describe the same state. *Download CSV* writes the same columns.
- **Reduced and canonical forms** (Rewrite > Reduced form, Rewrite > Canonical form): rewrite the graph and
  VOPs into the reduced or canonical form of Hsieh, Lim and Wang
  ([arXiv:2109.10210](https://arxiv.org/abs/2109.10210), Section III) without
  changing the state. The canonical form is unique, so two states are equal
  exactly when their canonical forms are. In scripts: `REDUCED_FORM` and `CANONICAL_FORM`.
- **Stim circuits** (File > Import > Stim circuit…, or drop a `.stim` file):
  paste a circuit in [Stim's format](https://github.com/quantumlib/Stim/blob/main/doc/file_format_stim_circuit.md)
  and it runs through GraphSim's `graphsim.Circuit` (Clifford gates,
  measurements, resets, MPP, noise channels, detectors and REPEAT blocks).
  Every qubit starts in |0>, and a slider below the graph steps through the
  circuit one gate at a time, or one layer (TICK) at a time, showing the graph
  state after each step and selecting the qubits it acted on. Keys: `[` and `]`
  step, Home and End jump, Space plays. The Circuit tab lists the steps with
  their measurement outcomes, sets the seed (every step follows the same
  shot), and turns noise off. QUBIT_COORDS place the qubits. Steps are not
  undo steps; editing the graph by hand leaves the stepper at that state.
  Noise in the shot is marked: a lost qubit (`HERALDED_ERASE`) is drawn
  dashed and faded and is cut out of the graph, a qubit carrying Pauli noise
  gets an amber halo, and in the Circuit tab erased results are grey and
  struck through, results flipped by noise are amber, and each step shows the
  noise it fired. The channels themselves are shown too: each noisy step
  carries chips with its X, Y, Z, loss and flip probabilities (two-qubit
  channels as each qubit's marginal), and a Noise channels table adds them up
  per qubit, with a toggle that shades the graph by it.
- **Qubit styles and labels** (Styles tab), on top of either drawing: named
  styles (Input, Output, Ancilla to start with, or your own) set a shape,
  outline and label that mark what a qubit is for, and each qubit can have
  its own label (`{i}` is its index). These are role channels and don't change
  as you compute; the fill and VOP text stay the drawing's (state channels)
  unless a style opts in to a fixed colour. Right-click a node, or long-press
  it on a touch screen, for a menu to style or label it. Styles and labels are
  saved in the JSON export and share links (not in scripts), and the SVG export
  draws the shapes and a legend.
- **Groups** (Groups tab): select qubits and press G (or Edit > Group, or
  Group in the right-click menu) to draw a named box around them. Click the
  box to select the whole group, drag it to move the qubits together, and
  rename or recolour it in the Groups tab. Shift+G ungroups. A qubit is in at
  most one group, and copying grouped qubits makes a new group. Groups are
  saved in the JSON export and drawn in the SVG and PNG exports.
- **Graph codes** (Code tab; off by default, see
  [Optional features](#optional-features)): group some qubits, then right-click one of them
  and choose *Set as code input*. That qubit is the input (the progenitor
  qubit), and the graph the group induces is read as an [[n, 1, d]] code with
  GraphSim's `GraphCode`; edges to other qubits are left out (the tab says how
  many). The group is renamed *Code 1*, *Code 2*, …. Right-click another
  qubit to move the input, or a qubit of another group to make that group the
  code. Ungrouping or deleting the group clears the code.
  The tab lists the stabilizer generators and logical X, Y and Z, and the
  distance (searched up to a weight that keeps large codes quick). Click an
  operator to highlight it on the graph, one halo per qubit (X red, Y blue,
  Z green); click it again for the next equivalent operator (times the
  stabilizers, lightest first; a stabilizer times the other generators).
  *Open encoder circuit* steps through the encoder in the Circuit tab. The
  input has a double border, and the Python snippet builds the code too.
- **Loss decoding** (Loss tab; off by default, see
  [Optional features](#optional-features)), for the code set in the Code tab: GraphSim's
  `LossDecoder` (method `greedy`) measures the logical X, Y, Z or an
  arbitrary basis while qubits can be lost (Bell, Pettersson and Paesani,
  [PRX Quantum 4, 020328](https://doi.org/10.1103/PRXQuantum.4.020328)).
  *Analyze* estimates the logical error rate by Monte Carlo at 20 loss
  probabilities and plots it against a bare qubit (error = loss), with the
  break-even point, the error rate at the tab's transmission η and the
  decoder's loss distance. Right-click qubits to give them their own
  transmission. *Start* steps through a decoding on the graph: a popup over
  the next qubit says which basis to measure it in, and *There* measures it
  (an undo step), *Lost* greys it out and *Random* draws at η. *To the end*
  in the tab draws every remaining step at once (or takes a circuit shot's
  `HERALDED_ERASE` losses). On success the logical operator (or the
  arbitrary-basis strategy and its target) is highlighted with the logical
  value; afterwards the input is in the matching eigenstate. The decision tree
  opens node by node (*Expand all* up to 10 code qubits), and clicking a node
  during a decoding replays that branch from the start.
- **LC equivalence** (LC tab): put two graphs in groups and pick them as A
  and B (matched by qubit number). The tab says whether they are
  LC-equivalent (Bouchet's test) and lists the steps from A to B: first a
  local Clifford on each qubit, so A's vertex operators match B's, then a
  short sequence of local complementations (GraphSim's `lc_sequence`), each
  of which changes only the edges. *Next step* does one step (the next
  complementation's qubit has a purple halo), *Apply all* does them all;
  they are logged as `VOP[name]` and `LC` lines. Graphs over 300 qubits are
  compared on request.
- **Split decomposition** (Rewrite > Split decomposition): redraws the graph on
  the canvas as the tree of cliques, stars and prime graphs it is glued
  together from (GraphSim's
  [`split_decomposition`](https://graphsim.readthedocs.io/en/latest/states/split-decomposition.html)),
  one box each. A square is a marker, which stands for everything on the other
  side of its dashed line. It works in VOP, stabilizer and ZX mode, on the graph
  that mode draws. This is drawing only: markers are not qubits and dashed lines
  are not CZ gates of the state, and your own layout and groups come back when
  you switch it off. You can keep applying gates meanwhile, and the drawing
  follows. In ZX mode it is also a valid ZX diagram of the state: a marker is a
  green spider with phase 0 and no output, and a dashed line is a Hadamard edge.
  Clicking a dashed line marks the smaller side of that split. Up to 300 qubits.
- **Import JSON** (File > Import > JSON…): adds the graph in a JSON file next to
  the current one instead of replacing it, with its positions, styles, labels
  and groups. A file with no groups comes in as one new group named after the
  file. The move log gets the new qubits and edges, so it still rebuilds the
  state.
- **Colour palettes**: the default, *GraphSim logo*, uses the colours of the
  GraphSim logo for the six cycles that applying S takes a VOP through (IA,
  YB, ZA, XB is one, and YC, IF, ZC, XF another). Each cycle has its own hue
  and gets darker with every S, and a cycle that differs from another by an H
  has a hue far from it: IA's cycle is blue and YC's amber. There are also
  *GraphSim logo (dark)* and *Greyscale (print)*. Every colour can be changed, and
  a palette can be saved to and loaded from a JSON file. The palette and the
  *Show state as* choice are remembered in the browser.
- **Vertex operator table** under Help > Vertex operator table: all 24
  VOPs as at most two Pauli gates or square roots of them, as H/S words, how they map X, Y and Z, and how each is drawn in a
  stabilizer graph.
- Gates, measurements, fusions, edge edits and local complementations, with a
  move log, undo/redo, share links and SVG/PNG export.
- **Python snippet** (File > Export as > Python snippet, or *Copy as Python*
  in the State tab): a script that builds the current state with the
  [graphsim Python package](https://github.com/zhiihan/graphsim)
  (`pip install graphstatesim`) and prints its VOPs, adjacency list and
  stabilizers. It puts each qubit in |+>, adds the edges, then applies the
  VOPs, so `vop_list()` and `adjacency_list()` give exactly what the app shows.
- **ZX diagram export** (File > Export as > PyZX graph or TikZ ZX diagram):
  the state's stabilizer graph as a ZX diagram, at the drawn positions, with
  one output wire per qubit. Solid nodes are green Z spiders, hollow nodes red
  X spiders, and loops and signs the phases π/2 and π. A hollow node is a Z
  spider followed by H, and the colour change rule that makes it an X spider
  also cancels the H on its edges to green spiders. So edges between spiders
  of the same colour are Hadamard edges and edges between a green and a red
  spider are plain wires, as in the app's drawing.
  - *PyZX graph (.zxg)*: PyZX's JSON format (version 2, PyZX 0.10.8 and
    later), which ZXLive also opens. Load it with
    `pyzx.Graph.from_json(open("clustersim.zxg").read())`. Spider *i* is qubit
    *i*, `g.outputs()` lists the qubits in order, and the scalar normalises the
    state, so `g.to_tensor(preserve_scalar=True)` is the state up to a global
    phase. `test/pyzx_roundtrip.py` checks this with PyZX itself.
  - *TikZ ZX diagram (.tex)*: a standalone LaTeX file. The picture uses the
    PyZX and TikZiT style names (`Z dot`, `X phase dot`, `hadamard edge`, ...),
    so it opens in TikZiT or can be pasted into a paper; the preamble defines
    them in the colours of the app's ZX mode, with Hadamard edges blue and dashed.

## Quick start

Needs Node.js 20.19+ or 22.12+.

```bash
npm install
npm run dev        # http://localhost:5173
```

```bash
npm test           # unit tests
npm run build      # static site in dist/
```

`dist/` can be served from any static host. It uses relative paths, so it also
works from a sub-folder. Pushes to `main` deploy it to GitHub Pages.

### Optional features

The Code and Loss tabs, and with them making graph codes, are switched off.
To turn them back on, set these to `true` in `.env`:

| Switch | Feature |
| --- | --- |
| `VITE_GRAPH_CODES` | The Code tab and *Set as code input* in the right-click menu |
| `VITE_LOSS_DECODING` | The Loss tab and per-qubit transmissions (needs `VITE_GRAPH_CODES`) |

To try them once without editing the file:

```bash
VITE_GRAPH_CODES=true VITE_LOSS_DECODING=true npm run dev
```

The code behind them stays in the source and its tests always run.

## Layout

| Path | What it is |
| --- | --- |
| `wasm/graphsim/` | GraphSim (git submodule of `zhiihan/GraphSim`, pinned) |
| `wasm/build.sh` | Builds the module with GraphSim's own bindings and copies it to `src/wasm/` |
| `src/wasm/` | The built module (`graphsim.mjs`, with the `.wasm` embedded) and its types |
| `src/core/` | `ClusterState` (port of ClusterSim's Python `ClusterState`), the script parser, stabilizer canonical form |
| `src/core/clifford.ts` | The 24 VOPs in Anders' notation: gate words and Pauli conjugations |
| `src/core/stabilizerGraph.ts` | Turns a state into an Elliott–Eastin–Caves stabilizer graph |
| `src/core/zxExport.ts` | The stabilizer graph as a ZX diagram: PyZX JSON and TikZ |
| `src/core/graphCode.ts` | Graph codes (`GraphCode`) and LC equivalence (`lc_operation`) as plain data |
| `src/core/splitDecomposition.ts` | The split decomposition (`split_decomposition`) as plain data |
| `src/core/lossDecoding.ts` | `LossDecoder` wrapper: decodings, Monte Carlo analysis, break-even |
| `src/features.ts` | Switches for optional features, set in `.env` |
| `src/app/codeTabs.ts` | The Code and LC tabs |
| `src/core/pauli.ts` | Products of signed Pauli strings, and the operators equivalent to one up to a stabilizer group |
| `src/core/noiseChannels.ts` | What each Stim noise channel does to each qubit, and the circuit's per-qubit error budget |
| `src/app/noiseChannelsView.ts` | Noise channel chips, budget table and graph shading in the Circuit tab |
| `src/app/lossTab.ts` | The Loss tab: plot, stepping through a decoding, decision tree |
| `src/app/splitView.ts`, `splitLayout.ts` | The split view, and where it puts boxes, qubits and markers |
| `src/app/session.ts` | Editing session: state, positions, qubit styles, labels and groups, move log, undo/redo (no DOM) |
| `src/app/session.worker.ts`, `sessionHost.ts` | Web Worker that owns the `Session` and the WebAssembly simulator, so long operations on large graphs don't freeze the page |
| `src/app/remoteSession.ts` | The page's side: a synchronous copy of the worker's state for drawing, async operations, busy state and Cancel |
| `src/app/sessionData.ts` | Operation and result types, and exports (JSON, Python) shared by both sides |
| `src/app/stateTable.ts` | The State tab's table (and its CSV) for each drawing: VOPs, stabilizer graph or ZX diagram |
| `src/app/qubitGroups.ts` | Named qubit groups: ids, names, colours, parsing |
| `src/app/qubitStyles.ts` | Named qubit styles for the Custom drawing: parsing, shapes as SVG |
| `src/app/contextMenu.ts` | The right-click / long-press menu |
| `src/app/graphView.ts` | Cytoscape.js drawing, selection order, SVG/PNG export |
| `src/app/palette.ts` | Colour presets, palette JSON import/export, text contrast |
| `src/main.ts` | Starts the page: the simulator, redrawing, and one `setup…` call for each part below |
| `src/app/page.ts`, `util.ts` | What `main.ts` hands to each part (session, view, redraw, run an edit), and small helpers |
| `src/app/toolbar.ts`, `menuBar.ts`, `graphMenu.ts`, `keyboard.ts` | The toolbar, the menu bar, the right-click menu's items and the shortcuts |
| `src/app/sidePanel.ts` | The side panel: opening, resizing, and closing tabs |
| `src/app/stateTab.ts`, `notationTab.ts`, `colours.ts`, `stylesTab.ts`, `groupsTab.ts`, `circuitTab.ts` | The side panel's other tabs (the Notation tab's colours are in `colours.ts`); `circuitTab.ts` also has the Stim import and the stepper |
| `src/app/settings.ts` | Loads and saves the choices kept in local storage |
| `src/app/files.ts`, `dialogs.ts`, `clipboard.ts`, `shareSync.ts` | Opening, importing and exporting; the dialogs; copy and paste; the link in the address bar |
| `index.html`, `src/style.css`, `src/icons.css` | The page's markup, its styles, and the Bootstrap icons it uses |
| `test/` | Vitest tests: `ClusterState`, the VOP table and stabilizer graphs (checked against 2×2 matrices), palettes, the session |

## Updating GraphSim

The built module in `src/wasm/` is committed, so you only need Emscripten when
the GraphSim submodule changes:

```bash
git submodule update --init
git -C wasm/graphsim checkout <commit or tag>
# with Emscripten 7.0.5 installed and activated (https://emscripten.org/docs/getting_started/):
npm run build:wasm
```

CI rebuilds the module from the pinned submodule with the same Emscripten
version and fails if the committed copy differs.

GraphSim has its own tests (pytest, run in its CI on every pull request). They
compare it with [Stim](https://github.com/quantumlib/Stim) on random Clifford
circuits and check the H/S gate words of the 24 VOPs that `src/core/clifford.ts`
uses, so a change there should come with a matching change to GraphSim's
`tests/test_local_clifford_mapping.py`.

## Known issues

- **Safari: the first edit about a second after another can lag by up to
  1 s.** Safari is slow to hand a message to the simulator's Web Worker for
  about 1 s after the worker answers a request, while the worker has no
  timers pending. The work itself is instant; the request waits to be picked
  up. File > New, followed by N, hits this window reliably.
  Measured in Safari 26.5.2 on macOS 26.5.2 (8 runs each, N pressed 300 ms
  after File > New): 678 ms median with the confirm dialog, 673 ms with
  the dialog skipped, 13 ms when N is pressed 3 s later, and 5 ms for N with
  no File > New. A no-op round trip to the worker waited 983 ms right after
  the previous request, 677 ms after 300 ms, 367 ms after 600 ms, and 0–1 ms
  after 1 s or more. Chrome doesn't show this.
  A repeating timer in the worker (even `setInterval(() => {}, 1000)`)
  removes the delay, but the app doesn't use one, because why it works isn't
  understood. Key presses made while a request waits are queued, not
  dropped, so pressing N twice still adds two qubits.

## Differences from the Dash app

- No compound groups, per-node styling or shapes yet.
- There are six fusions, one for each inequivalent pair of parities
  ([Löbl et al.](https://arxiv.org/abs/2405.02414), Table 1), each with success,
  failure (in the bases of either parity or their product) or loss. A
  loss has no outcomes. It cuts both qubits out of the graph and marks them as
  lost (faded, dashed outline). Each lost qubit puts a Z on all of its
  neighbours or on none, 50/50, and an amber halo marks the neighbours. The Z
  acts before the vertex operators, so on a qubit with an H it is an X. In the State
  tab, lost qubits read *lost*, and clicking a noisy qubit switches its Z on or
  off, for that qubit alone. The halo and the switch last until the next change
  to the state or its graph, as gates spread the noise; undo brings them back.
  *Clear loss marks* in the right-click menu removes the marks, not the noise.
  The move log
  records what happened, e.g. `FUSION_GATE[XXZZ-failure-ZZ-10] 0 1`, so replaying
  it repeats the outcomes (a loss's noise is logged as gates). The Dash app's `XYYZ` is `YXZY` here: it measured the
  two qubits in the opposite order to its name.
- Two-qubit gates and fusions pair qubits in the order you selected them.
- `MX`/`MY`/`MZ` without `[0]`/`[1]` measure with a random outcome, and
  `FUSION_GATE` with more than two qubits fuses consecutive pairs.
- Undo history is capped at 100 steps and kept in memory only.
- Share links: the address bar always holds a link to the current drawing
  (`#graph=…`): the state, qubit positions, styles, labels and groups (not
  the move log) in a small binary format (see `src/app/shareLink.ts`),
  deflate-compressed and base64url-encoded. It updates after every change.

