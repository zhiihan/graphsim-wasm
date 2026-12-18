// The 24 local Clifford operators (vertex operators) in Anders' notation:
// S. Anders, "Classical Simulation of Quantum Systems", PhD thesis,
// University of Innsbruck (2007), Section 2.2 and Table 2.1.
//
// `word` is the operator as a product of H and S matrices, read left to right
// (so "HS" applies S first), up to a global phase, with S = diag(1, i). The
// mapping was checked in zhiihan/graphsim (tests/test_local_clifford_mapping.py).
// `sh` is the shortest word in H and S alone, and `gates` writes the operator
// with at most two Pauli gates or square roots of Pauli gates.
// `conj` is U X U†, U Y U†, U Z U†. All four are checked in test/stabilizerGraph.test.ts.

export interface CliffordInfo {
  name: string;
  word: string;
  /** Shortest word in H and S alone, read the same way as `word`. */
  sh: string;
  /**
   * At most two Pauli gates or quarter turns about a Pauli axis, read the
   * same way as `word`, with √P = exp(-iπ/4 P) up to a global phase (√Z = S).
   */
  gates: string;
  conj: [string, string, string];
}

export const CLIFFORDS: CliffordInfo[] = [
  { name: "IA", word: "I", sh: "I", gates: "I", conj: ["+X", "+Y", "+Z"] },
  { name: "XA", word: "X", sh: "HSSH", gates: "X", conj: ["+X", "-Y", "-Z"] },
  { name: "YA", word: "Y", sh: "HSSHSS", gates: "Y", conj: ["-X", "+Y", "-Z"] },
  { name: "ZA", word: "Z", sh: "SS", gates: "Z", conj: ["-X", "-Y", "+Z"] },
  { name: "IB", word: "HSSHS", sh: "HSSHS", gates: "X √Z", conj: ["-Y", "-X", "-Z"] },
  { name: "XB", word: "SSS", sh: "SSS", gates: "√Z†", conj: ["-Y", "+X", "+Z"] },
  { name: "YB", word: "S", sh: "S", gates: "√Z", conj: ["+Y", "-X", "+Z"] },
  { name: "ZB", word: "HSSHSSS", sh: "SHSSH", gates: "√Z X", conj: ["+Y", "+X", "-Z"] },
  { name: "IC", word: "HSSHSSH", sh: "SSHSS", gates: "Z √Y", conj: ["-Z", "-Y", "-X"] },
  { name: "XC", word: "HSS", sh: "HSS", gates: "√Y", conj: ["-Z", "+Y", "+X"] },
  { name: "YC", word: "H", sh: "H", gates: "X √Y", conj: ["+Z", "-Y", "+X"] },
  { name: "ZC", word: "SSH", sh: "SSH", gates: "√Y†", conj: ["+Z", "+Y", "-X"] },
  { name: "ID", word: "SSSHS", sh: "HSHSS", gates: "√X Z", conj: ["-X", "-Z", "-Y"] },
  { name: "XD", word: "SSHSH", sh: "SHSSS", gates: "Z √X", conj: ["-X", "+Z", "+Y"] },
  { name: "YD", word: "SHS", sh: "SHS", gates: "√X†", conj: ["+X", "-Z", "+Y"] },
  { name: "ZD", word: "HSH", sh: "HSH", gates: "√X", conj: ["+X", "+Z", "-Y"] },
  { name: "IE", word: "SHSH", sh: "HSSS", gates: "√Z √X", conj: ["+Y", "+Z", "+X"] },
  { name: "XE", word: "SSHS", sh: "SSHS", gates: "√Z √X†", conj: ["+Y", "-Z", "-X"] },
  { name: "YE", word: "SSSHSH", sh: "HSHSSH", gates: "√Z† √X", conj: ["-Y", "+Z", "-X"] },
  { name: "ZE", word: "HS", sh: "HS", gates: "√Y √Z†", conj: ["-Y", "-Z", "+X"] },
  { name: "IF", word: "SH", sh: "SH", gates: "√X† √Z†", conj: ["+Z", "+X", "+Y"] },
  { name: "XF", word: "SSSH", sh: "HSHS", gates: "√X √Z", conj: ["+Z", "-X", "-Y"] },
  { name: "YF", word: "SHSSHSSH", sh: "HSHSSS", gates: "√Y √X", conj: ["-Z", "+X", "-Y"] },
  { name: "ZF", word: "SHSS", sh: "SHSS", gates: "√Z √Y", conj: ["-Z", "-X", "+Y"] },
];

/** Common names, with S = diag(1, i) as in GraphSim. */
export const CLIFFORD_ALIASES: Record<string, string> = {
  IA: "I", XA: "X", YA: "Y", ZA: "Z", YB: "S", XB: "S†", YC: "H",
};
