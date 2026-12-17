"""Generate parity fixtures: random scripts run through the Python ClusterState.

Needs the Python ClusterState from zhiihan/ClusterSim, installed with
GraphSim 0.4.0 or later. From this repository's root, with a ClusterSim
checkout next to it:

    uv run --project ../ClusterSim python test/gen_parity_fixtures.py

Writes test/fixtures/parity.json, which test/parity.test.ts replays through
the TypeScript/WebAssembly port.

Three kinds of script:

* "physical": a graph is built first, then only gates, measurements and
  fusions.
* "graph": graph edits (edges, LC), local Cliffords, duplicates and removals.
* "mixed": all of the above, interleaved.

For every kind the graph representation (adjacency and VOPs) must match
exactly, not just the quantum state. This needs GraphSim 0.4.0 or later,
which picks the lowest-numbered neighbor where it has a choice; older versions
took the first one in a hash set, whose order differs between C++ standard
libraries (libstdc++ for the Linux wheel, libc++ for WebAssembly), so "mixed"
scripts could give different states on different platforms.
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


def mixed_script(rng: random.Random) -> str:
    n = rng.randint(2, 9)
    lines = [f"ADD_NODE {' '.join(map(str, range(n)))}"]
    for _ in range(rng.randint(5, 60)):
        kind = rng.random()
        if kind < 0.3:
            op = rng.choice(SINGLE)
            qs = rng.sample(range(n), rng.randint(1, min(3, n)))
            lines.append(f"{op} {' '.join(map(str, qs))}")
        elif kind < 0.5:
            a, b = rng.sample(range(n), 2)
            lines.append(f"{rng.choice(['CZ', 'CX'])} {a} {b}")
        elif kind < 0.7:
            a, b = rng.sample(range(n), 2)
            lines.append(f"{rng.choice(EDGE_EDITS)} {a} {b}")
        elif kind < 0.85:
            lines.append(f"M{rng.choice('XYZ')}[{rng.randint(0, 1)}] {rng.randrange(n)}")
        elif kind < 0.92:
            a, b = rng.sample(range(n), 2)
            lines.append(f"FUSION_GATE[{rng.choice(['XXZZ', 'XZZX', 'XYYZ'])}] {a} {b}")
        elif kind < 0.96 and n < 14:
            qs = sorted(rng.sample(range(n), rng.randint(1, min(3, n))))
            lines.append(f"DUPLICATE {' '.join(map(str, qs))}")
            n += len(qs)
        elif n > 3:
            lines.append(f"REMOVE_NODE {rng.randrange(n)}")
            n -= 1
    return "\n".join(lines)


SCRIPTS = {"physical": physical_script, "graph": graph_script, "mixed": mixed_script}


def main(count: int = 450, seed: int = 1234) -> None:
    rng = random.Random(seed)
    cases = []
    for i in range(count):
        kind = list(SCRIPTS)[i % len(SCRIPTS)]
        script = SCRIPTS[kind](rng)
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
