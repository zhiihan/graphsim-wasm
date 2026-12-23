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
  split_decomposition(): SplitDecomposition | null;
  is_reduced(): boolean;
  is_canonical(): boolean;
  lc_equivalent(_0: GraphRegister): boolean;
  num_qubits(): number;
  H(_0: number): void;
  S(_0: number): void;
  S_DAG(_0: number): void;
  X(_0: number): void;
  Y(_0: number): void;
  Z(_0: number): void;
  SQRT_X(_0: number): void;
  SQRT_X_DAG(_0: number): void;
  SQRT_Y(_0: number): void;
  SQRT_Y_DAG(_0: number): void;
  I(_0: number): void;
  CZ(_0: number, _1: number): void;
  CX(_0: number, _1: number): void;
  VOP_index(_0: number, _1: number): void;
  lc_rewrite(_0: number): void;
  local_complement(_0: number): void;
  add_edge(_0: number, _1: number): void;
  del_edge(_0: number, _1: number): void;
  toggle_edge(_0: number, _1: number): void;
  VOP(_0: number, _1: EmbindString): void;
  measure(_0: number, _1: number, _2: EmbindString): number;
  split_decomposition(_0: EmbindString): SplitDecomposition | null;
  adjacency_list(): any;
  vop_list(): any;
  stabilizer_list(): any;
  canonical_stabilizers(): any;
  lc_operation(_0: GraphRegister): any;
  lc_sequence(_0: GraphRegister): any;
}

export interface SplitDecomposition extends ClassHandle {
  recompose(): GraphRegister | null;
  is_prime(): boolean;
  is_distance_hereditary(): boolean;
  num_qubits(): number;
  nodes(): any;
  marker_pairs(): any;
  splits(): any;
}

export interface ShotResult extends ClassHandle {
  readonly frame: string;
  readonly measurements: any;
  readonly detectors: any;
  readonly observables: any;
  readonly erased: any;
  readonly errors: any;
  readonly flipped: any;
  readonly lost: any;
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

export interface GraphCode extends ClassHandle {
  register(): GraphRegister | null;
  encoder_circuit(): Circuit | null;
  n(): number;
  k(): number;
  inputs(): any;
  qubits(): any;
  stabilizers(): any;
  logical_x(): any;
  logical_z(): any;
  canonical_logicals(): any;
  distance(): any;
  distance(_0: any): any;
  min_weight_logical(): any;
  min_weight_logical(_0: any): any;
}

export interface LossDecoder extends ClassHandle {
  logical(): number;
  basis(): string;
  method(): string;
  policy(): string;
  transmission(): any;
  decode(): any;
  decode(_0: any): any;
  logical_outcome(_0: any, _1: any): number;
  sample(_0: any, _1: number): any;
  sample_shot(_0: any, _1: number, _2: number): any;
  sample_shots(_0: any, _1: number, _2: number): any;
  sample_shots(_0: any, _1: number, _2: number, _3: number): any;
  loss_distance(): any;
  loss_distance(_0: any): any;
}

interface EmbindModule {
  GraphRegister: {
    new(_0: number): GraphRegister;
    new(_0: number, _1: number): GraphRegister;
  };
  SplitDecomposition: {};
  ShotResult: {};
  CompiledMeasurementSampler: {};
  CompiledDetectorSampler: {};
  Circuit: {
    new(): Circuit;
    new(_0: EmbindString): Circuit;
  };
  GraphCode: {
    new(_0: GraphRegister, _1: any): GraphCode;
    from_circuit(_0: Circuit, _1: number): GraphCode | null;
    from_circuit(_0: Circuit, _1: number, _2: number): GraphCode | null;
    from_edges(_0: any, _1: number): GraphCode | null;
    from_edges(_0: any, _1: number, _2: any): GraphCode | null;
  };
  LossDecoder: {
    new(_0: GraphCode, _1: EmbindString): LossDecoder;
    new(_0: GraphCode, _1: EmbindString, _2: any): LossDecoder;
    new(_0: GraphCode, _1: EmbindString, _2: any, _3: any): LossDecoder;
  };
  set_default_fast_cphase(_0: boolean): void;
  default_fast_cphase(): boolean;
  supported_gates(): any;
}

export type MainModule = WasmModule & EmbindModule;
export default function MainModuleFactory (options?: unknown): Promise<MainModule>;
