// Physical fusions: destructive Bell state measurements of two qubits.
//
// A fusion that succeeds measures two parities, P1 P2 and Q1 Q2, and so also
// their product. Up to that product and the order of the parities there are
// six of them (Table 1 of Löbl et al., arXiv:2405.02414). Each is named by its
// two parities: XYYZ on qubits a, b measures X_a Y_b and Y_a Z_b.
//
// Nothing here touches the WebAssembly simulator, so the page can use it.

export type Pauli = "X" | "Y" | "Z";
/** A two-qubit parity: a Pauli on each qubit. */
export type Parity = `${Pauli}${Pauli}`;

export const FUSION_TYPES = ["XXZZ", "XYYX", "XZZX", "YZZY", "XYYZ", "YXZY"] as const;
export type FusionType = (typeof FUSION_TYPES)[number];

export type FusionResult = "success" | "failure" | "loss";
/** What to do when a fusion is applied: "random" is success or failure, 50/50. */
export type FusionMode = FusionResult | "random";
/** 0: (0,0), 1: (0,1), 2: (1,0), 3: (1,1), -1: random. */
export type FusionForce = -1 | 0 | 1 | 2 | 3;
/** Which parity a failed fusion reads qubit by qubit: the first, the second, or their product. */
export type FailureParity = 0 | 1 | 2;
/** The second parity, as in Table A3 of the paper. */
export const DEFAULT_FAILURE: FailureParity = 1;

/** One fusion as it happened: enough to repeat it. A loss has no outcomes. */
export interface Fusion {
  type: FusionType;
  result: FusionResult;
  failure: FailureParity;
  outcomes: [number, number] | null;
}

const thirdPauli = (p: Pauli, q: Pauli) => [..."XYZ"].find((r) => r !== p && r !== q) as Pauli;

/** The three parities a successful fusion fixes: the two in its name, then their product (up to sign). */
export function fusionParities(type: FusionType): [Parity, Parity, Parity] {
  const [p1, p2, q1, q2] = type as unknown as Pauli[];
  return [`${p1}${p2}`, `${q1}${q2}`, `${thirdPauli(p1, q1)}${thirdPauli(p2, q2)}`];
}

export function parseFusionType(name: string): FusionType {
  const type = FUSION_TYPES.find((t) => t === name.toUpperCase());
  if (!type) throw new Error(`Unknown fusion type ${name}: use one of ${FUSION_TYPES.join(", ")}`);
  return type;
}

/**
 * The script argument of a fusion: XXZZ-success-01, XXZZ-failure-ZZ-10 (the
 * bases read on the two qubits, then their outcomes) or XXZZ-loss.
 */
export function formatFusion(f: Fusion): string {
  if (f.result === "loss" || !f.outcomes) return `${f.type}-loss`;
  const bits = f.outcomes.join("");
  return f.result === "success" ? `${f.type}-success-${bits}` : `${f.type}-failure-${fusionParities(f.type)[f.failure]}-${bits}`;
}

/**
 * Read a script argument. What is left out takes its default: XXZZ is a
 * success with outcomes 00, and XXZZ-failure reads the second parity's bases.
 */
export function parseFusion(arg: string | null): Fusion {
  const [name, result = "success", ...rest] = (arg ?? "XXZZ").split("-");
  const type = parseFusionType(name);
  const bad = () => new Error(`Invalid fusion [${arg}]: use e.g. [${type}-success-01], [${type}-failure-${fusionParities(type)[1]}-10] or [${type}-loss]`);

  const kind = result.toLowerCase();
  if (kind !== "success" && kind !== "failure" && kind !== "loss") throw bad();
  if (kind === "loss") {
    if (rest.length) throw bad();
    return { type, result: kind, failure: DEFAULT_FAILURE, outcomes: null };
  }
  let failure = DEFAULT_FAILURE;
  if (kind === "failure" && rest.length && /^[XYZ]{2}$/i.test(rest[0])) {
    const i = fusionParities(type).indexOf(rest.shift()!.toUpperCase() as Parity);
    if (i < 0) throw bad();
    failure = i as FailureParity;
  }
  const bits = rest.shift() ?? "00";
  if (!/^[01]{2}$/.test(bits) || rest.length) throw bad();
  return { type, result: kind, failure, outcomes: [Number(bits[0]), Number(bits[1])] };
}

/** What a fusion of qubits a and b measured, e.g. "X0 X1 = 0, Z0 Z1 = 1". */
export function describeFusion(f: Fusion, a: number, b: number): string {
  if (f.result === "loss" || !f.outcomes) return `fusion of ${a} and ${b} lost, no outcomes`;
  const parities = fusionParities(f.type);
  const [m0, m1] = f.outcomes;
  if (f.result === "failure") {
    const [p, q] = parities[f.failure];
    return `fusion of ${a} and ${b} failed: ${p}${a} = ${m0}, ${q}${b} = ${m1}`;
  }
  const parity = (p: Parity) => `${p[0]}${a} ${p[1]}${b}`;
  return `fused ${a} and ${b}: ${parity(parities[0])} = ${m0}, ${parity(parities[1])} = ${m1}`;
}
