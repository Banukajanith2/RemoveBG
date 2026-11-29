// Typed messages between the main thread and the inference worker.
// Pixel data always moves as transferables (ImageBitmap, ArrayBuffer), never copied.

import type { AlphaMode } from '../core/mask/upscale';
import type { Backend } from '../models/manifest';

export type BackendPref = 'auto' | Backend;
/** Which onnxruntime-web build the worker loads. The webgpu build can also run the wasm EP. */
export type OrtFlavor = 'wasm' | 'webgpu';

export type ErrorKind = 'memory' | 'network' | 'integrity' | 'too-large' | 'unsupported' | 'unknown';

export interface WorkerError {
  kind: ErrorKind;
  message: string;
  maxSupported?: { width: number; height: number };
}

export interface BackendInfo {
  backend: Backend;
  modelId: string;
  threads: number;
  crossOriginIsolated: boolean;
  adapter?: string;
  /** Why the preferred backend was not used, in plain language. */
  notes: string[];
  /** New self-test outcomes for the main thread to remember (key -> result). */
  selfTestRecords: Record<string, SelfTestOutcome>;
}

export type SelfTestOutcome = 'pass' | 'fail';
export type CutoutChoice = 'fast' | 'fast-gpu' | 'hq';

export interface Timings {
  [k: string]: number;
}

export interface CutoutResult {
  mask: Uint8Array;
  width: number;
  height: number;
  info: BackendInfo;
  timings: Timings;
}

export interface ExportResult {
  blob: Blob;
  width: number;
  height: number;
  timings: Timings;
}

export interface RefineResult {
  mask: Uint8Array;
  width: number;
  height: number;
  timings: Timings;
}

export type Request =
  | {
      type: 'init';
      flavor: OrtFlavor;
      pref: BackendPref;
      modelOverride?: string | undefined;
      /** Remembered WebGPU self-test outcomes, so the test runs once per device and model. */
      selfTests?: Record<string, SelfTestOutcome>;
      /** Which cut-out model: Fast (default), Fast GPU (fp16) or High quality (BiRefNet). The last two need WebGPU. */
      cutoutChoice?: CutoutChoice;
    }
  | { type: 'sam-encode'; image: ImageBitmap; key: string }
  | {
      type: 'sam-decode';
      key: string;
      coords: Float32Array;
      labels: Float32Array;
      count: number;
      frame: { srcW: number; srcH: number; w: number; h: number };
    }
  | { type: 'cutout'; image: ImageBitmap }
  | {
      type: 'export';
      image: ImageBitmap;
      mask: Uint8Array;
      maskWidth: number;
      maskHeight: number;
      mode: AlphaMode;
      color?: [number, number, number];
    }
  | {
      /** Edge refinement: image already resized to the working size, mask at any size. */
      type: 'refine';
      image: ImageBitmap;
      mask: Uint8Array;
      maskWidth: number;
      maskHeight: number;
    };

export interface SamEncodeResult {
  cached: boolean;
  backend: Backend;
  timings: Timings;
  /** New self-test outcomes to remember. */
  selfTestRecords: Record<string, SelfTestOutcome>;
  notes: string[];
}

export interface SamCandidate {
  /** Work-resolution mask (frame.w x frame.h), 0 or 255. */
  mask: Uint8Array;
  iou: number;
  index: number;
}

export interface SamDecodeResult {
  candidates: SamCandidate[];
  timings: Timings;
}

export interface ResultMap {
  init: { ok: true };
  'sam-encode': SamEncodeResult;
  'sam-decode': SamDecodeResult;
  cutout: CutoutResult;
  export: ExportResult;
  refine: RefineResult;
}

export type Progress =
  | { phase: 'download'; loaded: number; total: number; cached: boolean; what?: 'cutout' | 'selection' | 'engine' }
  | { phase: 'encode'; backend: Backend }
  | { phase: 'init'; backend: Backend; modelId: string }
  | { phase: 'selftest'; backend: Backend; modelId: string }
  | { phase: 'infer'; backend: Backend; modelId: string }
  | { phase: 'export' };

export type ToWorker = { id: number } & Request;

export type FromWorker =
  | { id: number; kind: 'ok'; result: ResultMap[keyof ResultMap] }
  | { id: number; kind: 'error'; error: WorkerError }
  | { id: number; kind: 'progress'; progress: Progress };
