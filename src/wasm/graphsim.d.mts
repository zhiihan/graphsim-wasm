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
  numQubits(): number;
  H(_0: number): void;
  S(_0: number): void;
  X(_0: number): void;
  Z(_0: number): void;
  I(_0: number): void;
  CZ(_0: number, _1: number): void;
  CX(_0: number, _1: number): void;
  vopInt(_0: number, _1: number): void;
  invertNeighborhood(_0: number): void;
  localComplementation(_0: number): void;
  addEdge(_0: number, _1: number): void;
  delEdge(_0: number, _1: number): void;
  toggleEdge(_0: number, _1: number): void;
  vopName(_0: number, _1: EmbindString): void;
  measure(_0: number, _1: number, _2: EmbindString): number;
  adjacencyList(): any;
  vopList(): any;
  stabilizerList(): any;
}

interface EmbindModule {
  GraphRegister: {
    new(_0: number): GraphRegister;
  };
}

export type MainModule = WasmModule & EmbindModule;
export default function MainModuleFactory (options?: unknown): Promise<MainModule>;
