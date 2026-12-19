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
  fast_cphase: boolean;
  copy(): GraphRegister | null;
  merge(_0: GraphRegister): GraphRegister | null;
  reduced_form(): GraphRegister | null;
  canonical_form(): GraphRegister | null;
  reduce(): void;
  canonicalize(): void;
  is_reduced(): boolean;
  is_canonical(): boolean;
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
  canonical_stabilizers(): any;
}

export interface ShotResult extends ClassHandle {
  readonly frame: string;
  readonly measurements: any;
  readonly detectors: any;
  readonly observables: any;
  readonly erased: any;
  readonly errors: any;
  readonly flipped: any;
  register(): GraphRegister | null;
}

export interface CompiledMeasurementSampler extends ClassHandle {
  sample(_0: number): any;
}

export interface CompiledDetectorSampler extends ClassHandle {
  sample(_0: number): any;
  sample(_0: number, _1: any): any;
}

export interface Circuit extends ClassHandle {
  copy(): Circuit | null;
  simulate_shot(): ShotResult | null;
  compile_sampler(): CompiledMeasurementSampler | null;
  compile_detector_sampler(): CompiledDetectorSampler | null;
  equals(_0: Circuit): boolean;
  num_qubits(): number;
  num_measurements(): number;
  num_detectors(): number;
  num_observables(): number;
  simulate_shot(_0: number): ShotResult | null;
  compile_sampler(_0: number): CompiledMeasurementSampler | null;
  compile_detector_sampler(_0: number): CompiledDetectorSampler | null;
  append_from_stim_program_text(_0: EmbindString): void;
  str(): string;
  toString(): string;
  append(_0: EmbindString, _1: any): void;
  append(_0: EmbindString, _1: any, _2: any): void;
}

interface EmbindModule {
  GraphRegister: {
    new(_0: number): GraphRegister;
    new(_0: number, _1: number): GraphRegister;
  };
  ShotResult: {};
  CompiledMeasurementSampler: {};
  CompiledDetectorSampler: {};
  Circuit: {
    new(): Circuit;
    new(_0: EmbindString): Circuit;
  };
  set_default_fast_cphase(_0: boolean): void;
  default_fast_cphase(): boolean;
  supported_gates(): any;
}

export type MainModule = WasmModule & EmbindModule;
export default function MainModuleFactory (options?: unknown): Promise<MainModule>;
