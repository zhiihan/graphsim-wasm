// The 24 local Clifford operators (vertex operators) in Anders' notation:
// S. Anders, "Classical Simulation of Quantum Systems", PhD thesis,
// University of Innsbruck (2007), Section 2.2 and Table 2.1.
//
// `word` is the operator as a product of H and S matrices, read left to right
// (so "HS" applies S first), up to a global phase, with S = diag(1, i). The
// mapping was checked in zhiihan/graphsim (tests/test_local_clifford_mapping.py).
// `conj` is U X U†, U Y U†, U Z U†. Both are checked in test/stabilizerGraph.test.ts.

export interface CliffordInfo {
  name: string;
  word: string;
  conj: [string, string, string];
}

export const CLIFFORDS: CliffordInfo[] = [
  { name: "IA", word: "I", conj: ["+X", "+Y", "+Z"] },
  { name: "XA", word: "X", conj: ["+X", "-Y", "-Z"] },
  { name: "YA", word: "Y", conj: ["-X", "+Y", "-Z"] },
  { name: "ZA", word: "Z", conj: ["-X", "-Y", "+Z"] },
  { name: "IB", word: "HSSHS", conj: ["-Y", "-X", "-Z"] },
  { name: "XB", word: "SSS", conj: ["-Y", "+X", "+Z"] },
  { name: "YB", word: "S", conj: ["+Y", "-X", "+Z"] },
  { name: "ZB", word: "HSSHSSS", conj: ["+Y", "+X", "-Z"] },
  { name: "IC", word: "HSSHSSH", conj: ["-Z", "-Y", "-X"] },
  { name: "XC", word: "HSS", conj: ["-Z", "+Y", "+X"] },
  { name: "YC", word: "H", conj: ["+Z", "-Y", "+X"] },
  { name: "ZC", word: "SSH", conj: ["+Z", "+Y", "-X"] },
  { name: "ID", word: "SSSHS", conj: ["-X", "-Z", "-Y"] },
  { name: "XD", word: "SSHSH", conj: ["-X", "+Z", "+Y"] },
  { name: "YD", word: "SHS", conj: ["+X", "-Z", "+Y"] },
  { name: "ZD", word: "HSH", conj: ["+X", "+Z", "-Y"] },
  { name: "IE", word: "SHSH", conj: ["+Y", "+Z", "+X"] },
  { name: "XE", word: "SSHS", conj: ["+Y", "-Z", "-X"] },
  { name: "YE", word: "SSSHSH", conj: ["-Y", "+Z", "-X"] },
  { name: "ZE", word: "HS", conj: ["-Y", "-Z", "+X"] },
  { name: "IF", word: "SH", conj: ["+Z", "+X", "+Y"] },
  { name: "XF", word: "SSSH", conj: ["+Z", "-X", "-Y"] },
  { name: "YF", word: "SHSSHSSH", conj: ["-Z", "+X", "-Y"] },
  { name: "ZF", word: "SHSS", conj: ["-Z", "-X", "+Y"] },
];

/** Common names, with S = diag(1, i) as in GraphSim. */
export const CLIFFORD_ALIASES: Record<string, string> = {
  IA: "I", XA: "X", YA: "Y", ZA: "Z", YB: "S", XB: "S†", YC: "H",
};
