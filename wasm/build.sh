#!/usr/bin/env bash
# Rebuild src/wasm/graphsim.mjs (+ graphsim.d.mts) from the GraphSim submodule,
# using GraphSim's own WebAssembly bindings and build script.
# Requires em++ on PATH (https://emscripten.org/docs/getting_started/).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
GRAPHSIM="$HERE/graphsim"
OUT="$HERE/../src/wasm"

if [ ! -f "$GRAPHSIM/wasm/build.sh" ]; then
  echo "GraphSim source missing; run: git submodule update --init" >&2
  exit 1
fi

"$GRAPHSIM/wasm/build.sh"
mkdir -p "$OUT"
cp "$GRAPHSIM/wasm/dist/graphsim.mjs" "$GRAPHSIM/wasm/dist/graphsim.d.mts" "$OUT/"
echo "Copied to $OUT"
