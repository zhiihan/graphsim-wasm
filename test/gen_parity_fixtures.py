"""Generate parity fixtures: random scripts run through the Python ClusterState.

Run from the repository root:

    uv run python web/test/gen_parity_fixtures.py

Writes web/test/fixtures/parity.json, which test/parity.test.ts replays
through the TypeScript/WebAssembly port.

Two kinds of script:

* "physical": a graph is built first, then only gates, measurements and
  fusions. The resulting quantum state must match.
* "graph": graph edits (edges, LC), local Cliffords and local complementations only. The
  graph representation (adjacency and VOPs) must match exactly.

They are kept apart because CZ, CX and measurements can leave GraphSim with
different but equivalent graphs depending on hash-set iteration order, which
differs between C++ standard libraries (libstdc++ for the Linux wheel, libc++
for macOS and WebAssembly). Edge edits and LC act on the graph, not the state,
so after such a step they can give different states on different platforms.
"""

import json
import random
from pathlib import Path

from clustersim.simulator import ClusterState

OUT = Path(__file__).parent / "fixtures" / "parity.json"

# Gates that act on the quantum state (LCR changes the graph, not the state).
GATES = ["H", "S", "X", "Y", "Z", "S_DAG", "LCR"]
# LC (local complementation without compensating VOPs) is a graph edit.
SINGLE = GATES + ["LC"]
EDGE_EDITS = ["ADD_EDGE", "REMOVE_EDGE", "TOGGLE_EDGE"]


def physical_script(rng: random.Random) -> str:
    n = rng.randint(2, 9)
    lines = [f"ADD_NODE {' '.join(map(str, range(n)))}"]
    for _ in range(rng.randint(0, 2 * n)):
        a, b = rng.sample(range(n), 2)
        lines.append(f"ADD_EDGE {a} {b}")
    for _ in range(rng.randint(5, 40)):
        kind = rng.random()
        if kind < 0.4:
            op = rng.choice(GATES)
            qs = rng.sample(range(n), rng.randint(1, min(3, n)))
            lines.append(f"{op} {' '.join(map(str, qs))}")
        elif kind < 0.75:
            a, b = rng.sample(range(n), 2)
            lines.append(f"{rng.choice(['CZ', 'CX'])} {a} {b}")
        elif kind < 0.92:
            lines.append(f"M{rng.choice('XYZ')}[{rng.randint(0, 1)}] {rng.randrange(n)}")
        else:
            a, b = rng.sample(range(n), 2)
            lines.append(f"FUSION_GATE[{rng.choice(['XXZZ', 'XZZX', 'XYYZ'])}] {a} {b}")
    return "\n".join(lines)


def graph_script(rng: random.Random) -> str:
    n = rng.randint(2, 9)
    lines = [f"ADD_NODE {' '.join(map(str, range(n)))}"]
    for _ in range(rng.randint(5, 40)):
        kind = rng.random()
        if kind < 0.4:
            op = rng.choice(SINGLE)
            qs = rng.sample(range(n), rng.randint(1, min(3, n)))
            lines.append(f"{op} {' '.join(map(str, qs))}")
        elif kind < 0.85:
            a, b = rng.sample(range(n), 2)
            lines.append(f"{rng.choice(EDGE_EDITS)} {a} {b}")
        elif kind < 0.93 and n < 14:
            qs = sorted(rng.sample(range(n), rng.randint(1, min(3, n))))
            lines.append(f"DUPLICATE {' '.join(map(str, qs))}")
            n += len(qs)
        elif n > 3:
            lines.append(f"REMOVE_NODE {rng.randrange(n)}")
            n -= 1
    return "\n".join(lines)


def main(count: int = 300, seed: int = 1234) -> None:
    rng = random.Random(seed)
    cases = []
    for i in range(count):
        kind = "physical" if i % 2 == 0 else "graph"
        script = physical_script(rng) if kind == "physical" else graph_script(rng)
        state = ClusterState.from_string(script)
        cases.append(
            {
                "kind": kind,
                "script": script,
                "stabilizers": state.stabilizers,
                "vops": state.vertex_operators,
                "adjacency": [sorted(n) for n in state.adjacency_list],
            }
        )
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(cases, indent=1) + "\n")
    print(f"Wrote {len(cases)} cases to {OUT}")


if __name__ == "__main__":
    main()
