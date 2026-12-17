# ClusterSim in the browser

A static, server-free version of the 2D ClusterSim app. The GraphSim C++
simulator is compiled to WebAssembly, and the app logic is TypeScript, so the
whole simulation runs in the visitor's browser.

## Quick start

```bash
cd web
npm install
npm run dev        # http://localhost:5173
```

```bash
npm test           # unit tests and Python parity tests
npm run build      # static site in web/dist
```

`web/dist` can be served from any static host (GitHub Pages, Netlify, an S3
bucket…). It uses relative paths, so it also works from a sub-folder.

## Layout

| Path | What it is |
| --- | --- |
| `wasm/graphsim/` | GraphSim C++ source (git submodule of `zhiihan/GraphSim`, pinned) |
| `wasm/bindings.cpp` | Emscripten (embind) bindings, mirroring GraphSim's pybind11 ones |
| `wasm/build.sh` | Compiles the module into `src/wasm/graphsim.mjs` |
| `src/core/` | `ClusterState` (port of `clustersim.simulator.ClusterState`), the script parser, stabilizer canonical form |
| `src/app/session.ts` | Editing session: state, positions, move log, undo/redo (no DOM) |
| `src/app/graphView.ts` | Cytoscape.js drawing, selection order, SVG/PNG export |
| `src/main.ts`, `index.html`, `src/style.css` | The page |
| `test/` | Vitest tests, including parity with the Python package |

## Rebuilding the WebAssembly module

The built module (`src/wasm/graphsim.mjs`) is committed, so you only need
Emscripten when GraphSim or `bindings.cpp` changes:

```bash
git submodule update --init
# with Emscripten installed and activated (https://emscripten.org/docs/getting_started/):
npm run build:wasm
```

## Parity with the Python package

`test/fixtures/parity.json` holds 300 random scripts and the results the
Python `ClusterState` gives for them. `npm test` replays them through the
TypeScript port. To regenerate (from the repository root):

```bash
uv run python web/test/gen_parity_fixtures.py
```

Scripts made only of gates, measurements and fusions are compared as quantum
states (canonical stabilizer groups). Scripts that edit the graph directly
(edges, `LC`) are compared as exact graphs and vertex operators, and contain no
CZ, CX or measurements. The two kinds are separate because after CZ, CX or a
measurement, GraphSim may hold a different but equivalent graph depending on the
C++ standard library's hash-set order (libstdc++ for the Linux wheel, libc++ for
macOS and WebAssembly). Edge edits and `LC` act on that graph rather than on
the state, so after such a step they can give different states on different
platforms, including between the Linux and macOS Python wheels.

## Differences from the Dash app

- No compound groups, per-node styling or shapes (the Python
  `FrontendClusterState` is not ported).
- Two-qubit gates and fusions pair qubits in the order you selected them.
- `MX`/`MY`/`MZ` without `[0]`/`[1]` measure with a random outcome (the Python
  parser crashes on these), and `FUSION_GATE` with more than two qubits fuses
  consecutive pairs, as the app does (the Python parser fuses every pair).
- Undo history is capped at 100 steps and kept in memory only.
- Share links: the move log can be put in the URL (`#script=…`).

## Licence

GraphSim is GPL-2.0-or-later, and the compiled module is linked into the
page, so a distributed build of this web app is covered by the GPL. The
ClusterSim code itself stays MIT, which is GPL-compatible.
