// Inference worker. Owns the ORT runtime and sessions so the main thread stays responsive.

import type { InferenceSession, Tensor } from 'onnxruntime-web';
import { DEFAULT_CUTOUT_MODEL, getModel, type Backend, type ModelSpec } from '../models/manifest';
import { rgbaToNCHW } from '../core/preprocess/normalize';
import { minMaxNormalize, sigmoid, unitToUint8 } from '../core/mask/post';
import { judgeSelfTest, selfTestImage, thumb16 } from '../core/selftest';
import { canvasWorks, composeInto, probeMaxCanvas } from '../core/export/compose';
import { loadModelBytes } from './loader';
import { loadOrt, type LoadedOrt } from './ort';
import { AppError, classifyError } from './errors';
import type {
  BackendInfo,
  BackendPref,
  CutoutResult,
  ExportResult,
  FromWorker,
  OrtFlavor,
  ProbeResult,
  Progress,
  SelfTestOutcome,
  ToWorker,
  Timings,
} from './protocol';

// The DOM lib is used project-wide, so describe the few worker globals we need.
const scope = self as unknown as {
  postMessage(message: unknown, transfer: Transferable[]): void;
  onmessage: ((ev: MessageEvent<ToWorker>) => void) | null;
};

interface GpuLike {
  requestAdapter(): Promise<{ info?: { vendor?: string; architecture?: string; description?: string } } | null>;
}

let config: {
  flavor: OrtFlavor;
  pref: BackendPref;
  modelOverride?: string | undefined;
  selfTests: Record<string, SelfTestOutcome>;
} = { flavor: 'wasm', pref: 'auto', selfTests: {} };
let runtime: LoadedOrt | null = null;
interface Active {
  session: InferenceSession;
  spec: ModelSpec;
  info: BackendInfo;
}
let active: Active | null = null;
let loading: Promise<Active> | null = null;

function post(msg: FromWorker, transfer: Transferable[] = []) {
  scope.postMessage(msg, transfer);
}

async function webgpuAdapter(): Promise<string | null> {
  const gpu = (navigator as unknown as { gpu?: GpuLike }).gpu;
  if (!gpu) return null;
  try {
    const a = await gpu.requestAdapter();
    if (!a) return null;
    const i = a.info ?? {};
    return [i.vendor, i.architecture, i.description].filter(Boolean).join(' ') || 'unknown adapter';
  } catch {
    return null;
  }
}

function prepareInput(spec: ModelSpec, rgba: Uint8ClampedArray): Float32Array {
  return rgbaToNCHW(rgba, spec.input.width, spec.input.height, spec.preprocess);
}

async function runModel(session: InferenceSession, spec: ModelSpec, input: Float32Array): Promise<Float32Array> {
  const { ort } = runtime!;
  const tensor = new ort.Tensor('float32', input, [1, 3, spec.input.height, spec.input.width]);
  let out: InferenceSession.OnnxValueMapType | undefined;
  try {
    out = await session.run({ [session.inputNames[0]!]: tensor });
    const t = out[session.outputNames[0]!] as Tensor;
    const data = (t.location === 'cpu' ? t.data : await t.getData()) as Float32Array;
    return data;
  } finally {
    tensor.dispose();
    if (out) for (const v of Object.values(out)) (v as Tensor).dispose();
  }
}

function postprocess(spec: ModelSpec, raw: Float32Array): Float32Array {
  return spec.output.post === 'minmax' ? minMaxNormalize(raw) : sigmoid(raw);
}

async function selfTest(session: InferenceSession, spec: ModelSpec): Promise<{ ok: boolean; reason?: string }> {
  const input = prepareInput(spec, selfTestImage(spec.input.width));
  const raw = await runModel(session, spec, input);
  const thumb = thumb16(postprocess(spec, raw), spec.input.width);
  return judgeSelfTest(raw, thumb, spec.selfTest?.thumb, spec.selfTest?.maxMeanAbsDiff ?? 0.05);
}

function progress(id: number, p: Progress) {
  post({ id, kind: 'progress', progress: p });
}

async function createSession(backend: Backend, bytes: Uint8Array): Promise<InferenceSession> {
  return runtime!.ort.InferenceSession.create(bytes, {
    executionProviders: [backend],
    graphOptimizationLevel: 'all',
  });
}

/** Loads the model lazily on first use and picks the backend (WebGPU with self-test, else WASM). */
async function ensureSession(id: number, timings: Timings): Promise<Active> {
  if (active) return active;
  if (loading) return loading;
  loading = (async (): Promise<Active> => {
    const t0 = performance.now();
    runtime ??= await loadOrt(config.flavor);
    timings.ortLoadMs = performance.now() - t0;

    const notes: string[] = [];
    const candidates: Backend[] = [];
    let adapter: string | null = null;
    if (config.pref !== 'wasm' && config.flavor === 'webgpu') {
      adapter = await webgpuAdapter();
      if (adapter) candidates.push('webgpu');
      else notes.push('WebGPU is not available in this browser, using WASM.');
    } else if (config.pref === 'webgpu') {
      notes.push('WebGPU is not available in this browser, using WASM.');
    }
    candidates.push('wasm');

    const records: Record<string, SelfTestOutcome> = {};
    for (const backend of candidates) {
      const spec = getModel(config.modelOverride ?? DEFAULT_CUTOUT_MODEL[backend]);
      const ortVersion: string = (runtime!.ort.env.versions as { web?: string } | undefined)?.web ?? 'unknown';
      const testKey = `${spec.id}|${spec.sha256.slice(0, 8)}|${adapter}|ort-${ortVersion}`;
      if (backend === 'webgpu' && config.selfTests[testKey] === 'fail') {
        notes.push('WebGPU gave wrong results on this device before, so WASM is used.');
        continue;
      }
      const tl = performance.now();
      const bytes = await loadModelBytes(spec, (p) => progress(id, { phase: 'download', ...p }));
      timings.modelLoadMs = performance.now() - tl;
      progress(id, { phase: 'init', backend });
      let session: InferenceSession;
      const ts = performance.now();
      try {
        session = await createSession(backend, bytes);
      } catch (e) {
        if (backend === 'wasm') throw e;
        notes.push(`WebGPU could not load the model (${classifyError(e).message}), using WASM.`);
        continue;
      }
      timings.sessionCreateMs = performance.now() - ts;
      if (backend === 'webgpu' && config.selfTests[testKey] !== 'pass') {
        progress(id, { phase: 'selftest', backend });
        const tt = performance.now();
        let r: { ok: boolean; reason?: string };
        try {
          r = await selfTest(session, spec);
        } catch (e) {
          r = { ok: false, reason: classifyError(e).message };
        }
        timings.selfTestMs = performance.now() - tt;
        records[testKey] = r.ok ? 'pass' : 'fail';
        if (!r.ok) {
          await session.release();
          notes.push(`WebGPU failed the self-test (${r.reason}), using WASM.`);
          continue;
        }
      }
      const info: BackendInfo = {
        backend,
        modelId: spec.id,
        threads: runtime.threads,
        crossOriginIsolated: self.crossOriginIsolated,
        notes,
        selfTestRecords: records,
        ...(backend === 'webgpu' && adapter ? { adapter } : {}),
      };
      active = { session, spec, info };
      return active;
    }
    throw new AppError('unsupported', 'No backend could run the model.');
  })();
  try {
    return await loading;
  } finally {
    loading = null;
  }
}

async function cutout(id: number, image: ImageBitmap): Promise<CutoutResult> {
  const timings: Timings = {};
  const { session, spec, info } = await ensureSession(id, timings);
  progress(id, { phase: 'infer' });
  const { width: w, height: h } = spec.input;
  const tp = performance.now();
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, w, h);
  image.close();
  const input = prepareInput(spec, ctx.getImageData(0, 0, w, h).data);
  timings.preprocessMs = performance.now() - tp;
  const ti = performance.now();
  const raw = await runModel(session, spec, input);
  timings.inferMs = performance.now() - ti;
  const tq = performance.now();
  const mask = unitToUint8(postprocess(spec, raw));
  timings.postprocessMs = performance.now() - tq;
  return { mask, width: w, height: h, info, timings };
}

async function exportImage(id: number, req: Extract<ToWorker, { type: 'export' }>): Promise<ExportResult> {
  progress(id, { phase: 'export' });
  const width = req.width ?? req.image.width;
  const height = req.height ?? req.image.height;
  if (!canvasWorks(width, height)) {
    req.image.close();
    throw new AppError('too-large', 'This image is larger than this browser can handle in one canvas.', {
      maxSupported: probeMaxCanvas(width, height),
    });
  }
  const t0 = performance.now();
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  composeInto(ctx, req.image, width, height, { data: req.mask, width: req.maskWidth, height: req.maskHeight }, req.mode, req.color);
  req.image.close();
  const t1 = performance.now();
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const t2 = performance.now();
  canvas.width = 1;
  canvas.height = 1;
  return { blob, width, height, timings: { maskUpscaleMs: t1 - t0, encodeMs: t2 - t1 } };
}

function probe(width: number, height: number): ProbeResult {
  const fits = canvasWorks(width, height);
  return { fits, maxSupported: fits ? { width, height } : probeMaxCanvas(width, height) };
}

scope.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'init':
        config = { flavor: msg.flavor, pref: msg.pref, modelOverride: msg.modelOverride, selfTests: msg.selfTests ?? {} };
        post({ id: msg.id, kind: 'ok', result: { ok: true } });
        break;
      case 'cutout': {
        const r = await cutout(msg.id, msg.image);
        post({ id: msg.id, kind: 'ok', result: r }, [r.mask.buffer]);
        break;
      }
      case 'export': {
        const r = await exportImage(msg.id, msg);
        post({ id: msg.id, kind: 'ok', result: r });
        break;
      }
      case 'probe':
        post({ id: msg.id, kind: 'ok', result: probe(msg.width, msg.height) });
        break;
    }
  } catch (e) {
    post({ id: msg.id, kind: 'error', error: classifyError(e) });
  }
};
