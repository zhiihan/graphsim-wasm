// TypeScript bindings for emscripten-generated code.  Automatically generated at compile time.
interface WasmModule {
}

type EmbindString = ArrayBuffer|Uint8Array|Uint8ClampedArray|Int8Array|string;
export interface ClassHandle {
  isAliasOf(other: ClassHandle): boolean;
  delete(): void;
  deleteLater(): this;
  isDeleted(): boolean;
  // @ts-ignore - If targeting lower than ESNext, this symbol might not exist.
  [Symbol.dispose](): void;
  clone(): this;
}
export interface GraphRegister extends ClassHandle {
  copy(): GraphRegister | null;
  merge(_0: GraphRegister): GraphRegister | null;
  num_qubits(): number;
  H(_0: number): void;
  S(_0: number): void;
  X(_0: number): void;
  Z(_0: number): void;
  I(_0: number): void;
  CZ(_0: number, _1: number): void;
  CX(_0: number, _1: number): void;
  VOP_index(_0: number, _1: number): void;
  invert_neighborhood(_0: number): void;
  local_complementation(_0: number): void;
  add_edge(_0: number, _1: number): void;
  del_edge(_0: number, _1: number): void;
  toggle_edge(_0: number, _1: number): void;
  VOP(_0: number, _1: EmbindString): void;
  measure(_0: number, _1: number, _2: EmbindString): number;
  adjacency_list(): any;
  vop_list(): any;
  stabilizer_list(): any;
}

interface EmbindModule {
  GraphRegister: {
    new(_0: number): GraphRegister;
  };
}

export type MainModule = WasmModule & EmbindModule;
export default function MainModuleFactory (options?: unknown): Promise<MainModule>;
