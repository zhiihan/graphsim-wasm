// Parser for ClusterSim's text format, e.g.
//
//   ADD_NODE 0 1 2      # comments are allowed
//   CZ 0 1 1 2
//   MX[0] 1
//   FUSION_GATE[XXZZ-success-01] 0 2
//
// Each command is NAME, an optional [ARG], then qubit indices.

export interface ParsedOp {
  name: string;
  qubits: number[];
  arg: string | null;
}

const COMMAND = /([A-Za-z_][A-Za-z0-9_]*)(?:\[([A-Za-z0-9_-]+)\])?\s*([^A-Za-z_]*)/g;

export function parseOps(text: string): ParsedOp[] {
  const body = text
    .split(/\r?\n/)
    .map((line) => line.split("#", 1)[0].trim())
    .filter(Boolean)
    .join(" ");

  const ops: ParsedOp[] = [];
  for (const m of body.matchAll(COMMAND)) {
    const qubits = (m[3] ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .map((tok) => {
        const n = Number(tok);
        if (!Number.isInteger(n) || n < 0) throw new Error(`Invalid qubit index "${tok}" after ${m[1]}`);
        return n;
      });
    ops.push({ name: m[1].toUpperCase(), qubits, arg: m[2] ?? null });
  }
  return ops;
}

export function formatOp(op: ParsedOp): string {
  const head = op.arg !== null ? `${op.name}[${op.arg}]` : op.name;
  return op.qubits.length ? `${head} ${op.qubits.join(" ")}` : head;
}
