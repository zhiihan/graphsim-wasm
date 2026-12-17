#!/usr/bin/env bash
# Compile GraphSim (C++) to WebAssembly with Emscripten.
# Requires emcc on PATH (https://emscripten.org/docs/getting_started/).
# Output: web/src/wasm/graphsim.mjs (+ .d.ts), with the .wasm embedded.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/graphsim/src"
OUT="$HERE/../src/wasm"
mkdir -p "$OUT"

if [ ! -f "$SRC/graphsim.cpp" ]; then
  echo "GraphSim source missing; run: git submodule update --init" >&2
  exit 1
fi

# -DNDEBUG matches the Python wheel (release build, asserts off).
em++ -O3 -std=c++17 -DNDEBUG \
  -I "$SRC" \
  "$HERE/bindings.cpp" "$SRC/graphsim.cpp" "$SRC/loccliff.cpp" "$SRC/stabilizer.cpp" \
  -lembind \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createGraphSim \
  -sSINGLE_FILE=1 -sALLOW_MEMORY_GROWTH=1 \
  -sENVIRONMENT=web,worker,node \
  --emit-tsd graphsim.d.mts \
  -o "$OUT/graphsim.mjs"

echo "Built $OUT/graphsim.mjs"
