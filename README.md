# graphsim-wasm

A graph-state (MBQC) simulator that runs entirely in the browser. The
[GraphSim](https://github.com/zhiihan/GraphSim) C++ simulator (Anders and
Briegel, [quant-ph/0504117](https://arxiv.org/abs/quant-ph/0504117)) is
compiled to WebAssembly, and the app is TypeScript, so there is no server.

This is the successor of the 2D app in
[ClusterSim](https://github.com/zhiihan/ClusterSim), which is built with Dash
and Python and will be deprecated.

## Features

- **Two ways to draw a state** (View tab):
  - *Coloured by vertex operator*: each qubit is filled with the colour of its
    vertex operator (VOP). VOP names follow S. Anders, *Classical Simulation of
    Quantum Systems*, PhD thesis, University of Innsbruck (2007), Section 2.2
    and Table 2.1.
  - *Stabilizer graph*: the notation of Elliott, Eastin and Caves
    ([quant-ph/0703278](https://arxiv.org/abs/quant-ph/0703278)), where a
    hollow node is H, a loop is S and a minus sign is Z. VOPs with permutation
    D or F have no such drawing, so the graph is redrawn with local
    complementations (same state, different edges).
- **Colour palettes**: the default, *By Clifford structure*, gives each
  permutation (A–F) its own colour and each sign symbol (I, X, Y, Z) a shade.
  There are also *By sign symbol*, *Classic (Dash app)*, *Colour-blind safe*,
  *Pastel*, *Dark* and *Greyscale (print)*. Every colour can be changed, and a
  palette can be saved to and loaded from a JSON file. The palette and drawing
  style are remembered in the browser.
- **Vertex operator table** in the Help tab (collapsed by default): all 24
  VOPs as H/S gate words, how they map X, Y and Z, and how each is drawn in a
  stabilizer graph.
- Gates, measurements, fusions, edge edits and local complementations, with a
  move log, undo/redo, share links and SVG/PNG export.

## Quick start

Needs Node.js 20.19+ or 22.12+.

```bash
npm install
npm run dev        # http://localhost:5173
```

```bash
npm test           # unit tests, and parity tests against the Python ClusterState
npm run build      # static site in dist/
```

`dist/` can be served from any static host. It uses relative paths, so it also
works from a sub-folder. Pushes to `main` deploy it to GitHub Pages.

## Layout

| Path | What it is |
| --- | --- |
| `wasm/graphsim/` | GraphSim (git submodule of `zhiihan/GraphSim`, pinned) |
| `wasm/build.sh` | Builds the module with GraphSim's own bindings and copies it to `src/wasm/` |
| `src/wasm/` | The built module (`graphsim.mjs`, with the `.wasm` embedded) and its types |
| `src/core/` | `ClusterState` (port of ClusterSim's Python `ClusterState`), the script parser, stabilizer canonical form |
| `src/core/clifford.ts` | The 24 VOPs in Anders' notation: gate words and Pauli conjugations |
| `src/core/stabilizerGraph.ts` | Turns a state into an Elliott–Eastin–Caves stabilizer graph |
| `src/app/session.ts` | Editing session: state, positions, move log, undo/redo (no DOM) |
| `src/app/graphView.ts` | Cytoscape.js drawing, selection order, SVG/PNG export |
| `src/app/palette.ts` | Colour presets, palette JSON import/export, text contrast |
| `src/main.ts`, `index.html`, `src/style.css` | The page |
| `test/` | Vitest tests: parity with the Python `ClusterState`, the VOP table and stabilizer graphs (checked against 2×2 matrices), palettes, the session |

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

## Parity with the Python ClusterState

`test/fixtures/parity.json` holds 450 random scripts (gates, measurements,
fusions, edge edits, local complementations, duplicates, removals) and the
graph, vertex operators and stabilizers the Python `ClusterState` gives for
them. `npm test` replays them and requires identical results. This relies on
GraphSim 0.4.0 or later, which picks neighbors deterministically, so every
build stores the same graph.

To regenerate the fixtures, with a ClusterSim checkout next to this one (its
Python environment must have GraphSim 0.4.0 or later):

```bash
uv run --project ../ClusterSim python test/gen_parity_fixtures.py
```

## Differences from the Dash app

- No compound groups, per-node styling or shapes yet.
- Two-qubit gates and fusions pair qubits in the order you selected them.
- `MX`/`MY`/`MZ` without `[0]`/`[1]` measure with a random outcome, and
  `FUSION_GATE` with more than two qubits fuses consecutive pairs.
- Undo history is capped at 100 steps and kept in memory only.
- Share links: the move log can be put in the URL (`#script=…`).

## License

GPL-2.0-or-later, like GraphSim, which is compiled into the page. See
[COPYING](COPYING).

The TypeScript code is ported from ClusterSim, which is under the MIT License:

> Copyright (c) 2018 Adam Kelly
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.
