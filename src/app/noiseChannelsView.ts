// The Circuit tab's picture of the noise channels themselves (not one shot):
// chips on each noisy step, a per-qubit table of the circuit's error budget,
// and halos on the graph shaded by it.

import { expectedPerShot, NOISE_KINDS, percent, total, type NoiseKind, type QubitNoise } from "../core/noiseChannels";

/**
 * One colour per kind of error. Kept apart from PAULI_COLORS (red, blue and
 * green), which the Code and Loss tabs use for operators and measurement
 * bases, so an error never looks like a basis.
 */
export const CHANNEL_COLORS: Record<NoiseKind, string> = { X: "#ea580c", Y: "#c026d3", Z: "#0891b2", loss: "#6b7280", flip: "#a16207" };

const LABELS: Record<NoiseKind, string> = { X: "X", Y: "Y", Z: "Z", loss: "loss", flip: "flip" };

/** "X 0.033%, Y 0.033%, Z 0.033%" for one qubit; "none" when it is noiseless. */
export function describeChannel(n: QubitNoise): string {
  const parts = NOISE_KINDS.filter((k) => n[k] > 0).map((k) => `${LABELS[k]} ${percent(n[k])}`);
  const text = parts.join(", ") || "none";
  return `${text}${n.heralded ? " (heralded)" : ""}${n.conditional ? " (only if no earlier error of the chain fired)" : ""}`;
}

/**
 * Chips for one step's channel: each kind of noise with its probability, the
 * largest over the step's qubits (two-qubit channels show each qubit's
 * marginal). The tooltip gives every qubit.
 */
export function channelChips(noise: QubitNoise[], qubits: number[]): HTMLElement {
  const box = document.createElement("span");
  box.className = "channel";
  for (const k of NOISE_KINDS) {
    const p = Math.max(...noise.map((n) => n[k]));
    if (!(p > 0)) continue;
    const chip = box.appendChild(document.createElement("span"));
    chip.className = "channel-chip";
    chip.style.setProperty("--chip", CHANNEL_COLORS[k]);
    chip.textContent = `${LABELS[k]} ${percent(p)}`;
  }
  box.title = noise.map((n, i) => `Qubit ${qubits[i] ?? "?"}: ${describeChannel(n)}`).join("\n");
  return box;
}

/** A colour with an alpha, as rgba(), from "#rrggbb". */
function tint(hex: string, alpha: number): string {
  const v = parseInt(hex.slice(1), 16);
  return `rgba(${v >> 16}, ${(v >> 8) & 255}, ${v & 255}, ${alpha.toFixed(3)})`;
}

/** The kind of noise a qubit is most likely to suffer. */
export function dominant(n: QubitNoise): NoiseKind {
  return NOISE_KINDS.reduce((a, k) => (n[k] > n[a] ? k : a), NOISE_KINDS[0]);
}

/** Halos for the graph: each noisy qubit in its dominant kind's colour, stronger the more noise it takes. */
export function channelHeat(budget: QubitNoise[]): Map<number, { color: string; opacity: number }> {
  const max = Math.max(0, ...budget.map(total));
  const out = new Map<number, { color: string; opacity: number }>();
  if (max <= 0) return out;
  budget.forEach((n, q) => {
    const t = total(n);
    if (t > 0) out.set(q, { color: CHANNEL_COLORS[dominant(n)], opacity: 0.15 + 0.7 * (t / max) });
  });
  return out;
}

const MAX_ROWS = 60;

/**
 * The error budget as a table: one row per noisy qubit, most noise first; a
 * cell's shade grows with its value against its column's largest.
 */
export function channelTable(budget: QubitNoise[], onPick: (q: number) => void): HTMLTableElement {
  const table = document.createElement("table");
  table.className = "channel-table";
  const head = table.createTHead().insertRow();
  for (const h of ["Qubit", ...NOISE_KINDS.map((k) => LABELS[k]), "Total"]) {
    const th = document.createElement("th");
    th.textContent = h;
    head.appendChild(th);
  }
  const kinds = NOISE_KINDS.filter((k) => budget.some((n) => n[k] > 0));
  // Hide columns that are zero everywhere.
  NOISE_KINDS.forEach((k, i) => {
    if (!kinds.includes(k)) head.cells[i + 1].hidden = true;
  });
  const max = Object.fromEntries(NOISE_KINDS.map((k) => [k, Math.max(0, ...budget.map((n) => n[k]))])) as Record<NoiseKind, number>;
  const rows = budget.map((n, q) => ({ q, n, t: total(n) })).filter((r) => r.t > 0);
  rows.sort((a, b) => b.t - a.t || a.q - b.q);
  const body = table.createTBody();
  for (const { q, n, t } of rows.slice(0, MAX_ROWS)) {
    const tr = body.insertRow();
    tr.title = `Select qubit ${q}`;
    tr.addEventListener("click", () => onPick(q));
    tr.insertCell().textContent = String(q);
    for (const k of NOISE_KINDS) {
      const td = tr.insertCell();
      td.hidden = !kinds.includes(k);
      td.textContent = n[k] > 0 ? percent(n[k]) : "";
      if (n[k] > 0) td.style.background = tint(CHANNEL_COLORS[k], 0.08 + 0.4 * (n[k] / max[k]));
    }
    tr.insertCell().textContent = percent(t);
  }
  if (rows.length > MAX_ROWS) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = 7;
    cell.className = "more";
    cell.textContent = `and ${rows.length - MAX_ROWS} more qubits`;
  }
  return table;
}

/** One line on the whole circuit: how many steps are noisy, and the expected errors per shot. */
export function channelSummary(steps: { noise?: QubitNoise[] | null }[]): string {
  const noisySteps = steps.filter((s) => s.noise?.length).length;
  const perShot = expectedPerShot(steps);
  const sums = NOISE_KINDS.map((k) => [k, perShot[k]] as const).filter(([, v]) => v > 0);
  const expected = sums.map(([k, v]) => `${LABELS[k]} ${+v.toPrecision(2)}`).join(", ");
  return `${noisySteps} noisy step${noisySteps === 1 ? "" : "s"}. Expected errors per shot: ${expected}. Each cell adds up the probabilities of the channels that act on the qubit (to first order).`;
}
