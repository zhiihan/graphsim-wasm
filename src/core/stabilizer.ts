// Canonical form of a stabilizer group, used to compare quantum states whose
// graph representations differ (e.g. after measurements, GraphSim may pick a
// different but equivalent graph depending on hash-set iteration order).

type Letter = "I" | "X" | "Y" | "Z";

interface Row {
  /** Global phase as a power of i. */
  ph: number;
  p: Letter[];
}

// a * b = i^ph * letter
const MUL: Record<Letter, Record<Letter, [number, Letter]>> = {
  I: { I: [0, "I"], X: [0, "X"], Y: [0, "Y"], Z: [0, "Z"] },
  X: { I: [0, "X"], X: [0, "I"], Y: [1, "Z"], Z: [3, "Y"] },
  Y: { I: [0, "Y"], X: [3, "Z"], Y: [0, "I"], Z: [1, "X"] },
  Z: { I: [0, "Z"], X: [1, "Y"], Y: [3, "X"], Z: [0, "I"] },
};

const xbit = (l: Letter) => l === "X" || l === "Y";
const zbit = (l: Letter) => l === "Z" || l === "Y";

function parseRow(s: string): Row {
  const m = /^(\+i| i|-i|\+|-)?([IXYZ]*)$/.exec(s);
  if (!m) throw new Error(`Bad Pauli string "${s}"`);
  const ph = { "+": 0, " i": 1, "+i": 1, "-": 2, "-i": 3 }[m[1] ?? "+"]!;
  return { ph, p: m[2].split("") as Letter[] };
}

function mul(a: Row, b: Row): Row {
  let ph = a.ph + b.ph;
  const p = a.p.map((l, i) => {
    const [k, r] = MUL[l][b.p[i]];
    ph += k;
    return r;
  });
  return { ph: ph % 4, p };
}

/**
 * Reduced row echelon form of the generators over the binary [X|Z] matrix,
 * with signs tracked. Two generator sets give the same output exactly when
 * they generate the same stabilizer group (i.e. describe the same state).
 */
export function canonicalStabilizers(generators: string[]): string[] {
  const rows = generators.map(parseRow);
  const n = rows[0]?.p.length ?? 0;
  const bit = (row: Row, c: number) => (c < n ? xbit(row.p[c]) : zbit(row.p[c - n]));
  let r = 0;
  for (let c = 0; c < 2 * n && r < rows.length; c++) {
    const piv = rows.findIndex((row, i) => i >= r && bit(row, c));
    if (piv < 0) continue;
    [rows[r], rows[piv]] = [rows[piv], rows[r]];
    for (let i = 0; i < rows.length; i++) if (i !== r && bit(rows[i], c)) rows[i] = mul(rows[i], rows[r]);
    r++;
  }
  return rows.map((row) => ["+", "+i", "-", "-i"][row.ph] + row.p.join(""));
}
