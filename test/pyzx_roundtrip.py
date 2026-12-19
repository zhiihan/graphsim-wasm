"""Check the PyZX export with PyZX itself.

    PYZX_CASES=/tmp/pyzx-cases.json npx vitest run test/zxExport.test.ts
    pip install pyzx numpy
    python test/pyzx_roundtrip.py /tmp/pyzx-cases.json

Each case is a random state exported as PyZX JSON with its stabilizers from
GraphSim. The script loads the JSON with pyzx.Graph.from_json, contracts it
to a state vector (keeping the scalar), and checks that the vector is
normalised and stabilized by every generator.
"""

import json
import sys

import numpy as np
import pyzx as zx

PAULI = {
    "I": np.eye(2),
    "X": np.array([[0, 1], [1, 0]]),
    "Y": np.array([[0, -1j], [1j, 0]]),
    "Z": np.diag([1, -1]),
}

cases = json.load(open(sys.argv[1]))
failures = 0
for k, case in enumerate(cases):
    g = zx.Graph.from_json(case["json"])
    psi = np.asarray(g.to_tensor(preserve_scalar=True)).reshape(-1)
    ok = abs(np.linalg.norm(psi) - 1) < 1e-9
    for s in case["stabilizers"]:
        m = np.array([[1]])
        for p in s[1:]:
            m = np.kron(m, PAULI[p])
        ok &= np.allclose((-1 if s[0] == "-" else 1) * (m @ psi), psi)
    if not ok:
        failures += 1
        print("case", k, "fails:", case["stabilizers"])
print(f"{len(cases)} cases, {failures} failures (pyzx {zx.__version__})")
sys.exit(1 if failures else 0)
