// Loads the GraphSim WebAssembly module once and shares it.
import createGraphSim, { type MainModule, type GraphRegister, type GraphCode, type LossDecoder } from "../wasm/graphsim.mjs";

export type { GraphRegister, GraphCode, LossDecoder };

let module: MainModule | null = null;
let loading: Promise<MainModule> | null = null;

/** Load the WebAssembly simulator. Call (and await) once before using ClusterState. */
export function initGraphSim(): Promise<MainModule> {
  if (module) return Promise.resolve(module);
  loading ??= createGraphSim().then((m) => (module = m));
  return loading;
}

export function graphsim(): MainModule {
  if (!module) throw new Error("GraphSim is not loaded yet: await initGraphSim() first.");
  return module;
}

// Embind objects live in WebAssembly memory and are not garbage collected.
// Free them when the JavaScript wrapper that owns them is collected.
const registry = new FinalizationRegistry<GraphRegister>((reg) => {
  if (!reg.isDeleted()) reg.delete();
});

export function track(owner: object, reg: GraphRegister): GraphRegister {
  registry.register(owner, reg, reg);
  return reg;
}

export function untrack(reg: GraphRegister): void {
  registry.unregister(reg);
  if (!reg.isDeleted()) reg.delete();
}
