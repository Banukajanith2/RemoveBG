// Loads one onnxruntime-web build and gives it its wasm binary, which we download ourselves
// (in parts, cached, SHA-256 checked) from our own origin. The wasm-only build is about
// 15 MB, the WebGPU build about 29 MB, so devices without WebGPU never download the bigger one.

import type * as OrtNS from 'onnxruntime-web';
import { ORT_VERSION, RUNTIME_WASM } from '../models/manifest';
import { loadFileBytes, type LoadProgress } from './loader';
import type { OrtFlavor } from './protocol';

export type Ort = typeof OrtNS;

export interface LoadedOrt {
  ort: Ort;
  flavor: OrtFlavor;
  threads: number;
}

export function defaultThreads(): number {
  if (!self.crossOriginIsolated) return 1; // SharedArrayBuffer unavailable
  const hc = navigator.hardwareConcurrency || 1;
  return Math.max(1, Math.min(4, Math.ceil(hc / 2)));
}

export async function loadOrt(flavor: OrtFlavor, onProgress: (p: LoadProgress) => void = () => {}): Promise<LoadedOrt> {
  const ort = (flavor === 'webgpu' ? await import('onnxruntime-web/webgpu') : await import('onnxruntime-web/wasm')) as unknown as Ort;
  const binary = await loadFileBytes(RUNTIME_WASM[flavor], `ort/${ORT_VERSION}/`, onProgress);
  const threads = defaultThreads();
  ort.env.wasm.wasmBinary = binary;
  ort.env.wasm.numThreads = threads;
  ort.env.wasm.proxy = false; // we are already in a worker
  ort.env.logLevel = 'warning';
  return { ort, flavor, threads };
}
