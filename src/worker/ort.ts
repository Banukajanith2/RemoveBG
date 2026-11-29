// Loads one onnxruntime-web build and points it at the wasm binary that Vite serves from
// our own origin. The wasm-only build is about 15 MB, the WebGPU build about 29 MB, so
// devices without WebGPU never download the bigger one.

import type * as OrtNS from 'onnxruntime-web';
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

export async function loadOrt(flavor: OrtFlavor): Promise<LoadedOrt> {
  let ort: Ort;
  let wasmUrl: string;
  if (flavor === 'webgpu') {
    ort = (await import('onnxruntime-web/webgpu')) as unknown as Ort;
    wasmUrl = (await import('onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url')).default;
  } else {
    ort = (await import('onnxruntime-web/wasm')) as unknown as Ort;
    wasmUrl = (await import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url')).default;
  }
  const threads = defaultThreads();
  ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href };
  ort.env.wasm.numThreads = threads;
  ort.env.wasm.proxy = false; // we are already in a worker
  ort.env.logLevel = 'warning';
  return { ort, flavor, threads };
}
