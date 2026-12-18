#!/usr/bin/env bash
# Rebuild src/wasm/graphsim.mjs (+ graphsim.d.mts, graphsim-version.json) from the GraphSim submodule,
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

# Record which GraphSim the module was built from, for Help > Version.
# Only fields that are the same on every rebuild, so the CI up-to-date check holds.
toml() { sed -n "s/^$1 *= *\"\(.*\)\"/\1/p" "$GRAPHSIM/pyproject.toml" | head -n 1; }
cat > "$OUT/graphsim-version.json" <<JSON
{
  "package": "$(toml name)",
  "version": "$(toml version)",
  "commit": "$(git -C "$GRAPHSIM" rev-parse HEAD)",
  "commitDate": "$(git -C "$GRAPHSIM" log -1 --format=%cs)",
  "emscripten": "$(em++ -dumpversion)"
}
JSON
echo "Copied to $OUT"
