// Main-thread client for the inference worker: promise-based calls with progress events.

import type { BackendPref, FromWorker, OrtFlavor, Progress, Request, ResultMap, WorkerError } from '../worker/protocol';

export class WorkerFailure extends Error {
  constructor(public error: WorkerError) {
    super(error.message);
  }
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  onProgress?: ((p: Progress) => void) | undefined;
}

interface GpuLike {
  requestAdapter(): Promise<unknown | null>;
}

/**
 * Picks which ORT build to load. Only devices with a WebGPU adapter get the bigger build,
 * and on Auto a device that failed the WebGPU self-test before goes straight to WASM.
 */
export async function chooseFlavor(pref: BackendPref, knownFail = false): Promise<OrtFlavor> {
  if (pref === 'wasm' || (pref === 'auto' && knownFail)) return 'wasm';
  const gpu = (navigator as unknown as { gpu?: GpuLike }).gpu;
  if (!gpu) return 'wasm';
  try {
    return (await gpu.requestAdapter()) ? 'webgpu' : 'wasm';
  } catch {
    return 'wasm';
  }
}

export class InferenceClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  constructor() {
    this.worker = new Worker(new URL('../worker/inference.worker.ts', import.meta.url), {
      type: 'module',
      name: 'inference',
    });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      const msg = ev.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.kind === 'progress') p.onProgress?.(msg.progress);
      else {
        this.pending.delete(msg.id);
        if (msg.kind === 'ok') p.resolve(msg.result);
        else p.reject(new WorkerFailure(msg.error));
      }
    };
    this.worker.onerror = (ev) => {
      const err = new WorkerFailure({ kind: 'unknown', message: ev.message || 'The worker crashed.' });
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
  }

  call<T extends Request['type']>(
    req: Extract<Request, { type: T }>,
    transfer: Transferable[] = [],
    onProgress?: (p: Progress) => void,
  ): Promise<ResultMap[T]> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
      this.worker.postMessage({ id, ...req }, transfer);
    });
  }

  terminate() {
    this.worker.terminate();
    const err = new WorkerFailure({ kind: 'unknown', message: 'Cancelled.' });
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }
}
