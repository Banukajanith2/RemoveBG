// Inference worker. Owns the ORT runtime and sessions so the main thread stays responsive.

import type { InferenceSession, Tensor } from 'onnxruntime-web';
import { DEFAULT_CUTOUT_MODEL, GPU_FAST_MODEL, HQ_MODEL, SAM_DECODER, SAM_ENCODER, getModel, type Backend, type ModelSpec } from '../models/manifest';
import { lowResToMask, SAM_LOWRES } from '../core/geometry/sam';
import { rgbaToNCHW } from '../core/preprocess/normalize';
import { minMaxNormalize, sigmoid, unitToUint8 } from '../core/mask/post';
import { judgeSelfTest, selfTestImage, thumb16 } from '../core/selftest';
import { exportPngStrips } from '../core/export/stripExport';
import { refineMask } from '../core/mask/refine';
import { resizeMask } from '../core/mask/upscale';
import { loadModelBytes } from './loader';
import { loadOrt, type LoadedOrt } from './ort';
import { AppError, classifyError } from './errors';
import type {
  BackendInfo,
  BackendPref,
  CutoutChoice,
  CutoutResult,
  ExportResult,
  FromWorker,
  OrtFlavor,
  RefineResult,
  Progress,
  SamDecodeResult,
  SamEncodeResult,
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
  cutoutChoice?: CutoutChoice | undefined;
} = { flavor: 'wasm', pref: 'auto', selfTests: {} };
let adapterPromise: Promise<string | null> | null = null;
const getAdapter = () => (adapterPromise ??= webgpuAdapter());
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
    runtime ??= await loadOrt(config.flavor, (p) => progress(id, { phase: 'download', what: 'engine', ...p }));
    timings.ortLoadMs = performance.now() - t0;

    const notes: string[] = [];
    const candidates: Backend[] = [];
    let adapter: string | null = null;
    if (config.pref !== 'wasm' && config.flavor === 'webgpu') {
      adapter = await getAdapter();
      if (adapter) candidates.push('webgpu');
      else notes.push('WebGPU is not available in this browser, using WASM.');
    } else if (config.pref === 'webgpu') {
      notes.push('WebGPU is not available in this browser, using WASM.');
    }
    candidates.push('wasm');

    const records: Record<string, SelfTestOutcome> = {};
    for (const backend of candidates) {
      const choice = config.cutoutChoice ?? 'fast';
      const gpuModel = choice === 'hq' ? HQ_MODEL : choice === 'fast-gpu' ? GPU_FAST_MODEL : DEFAULT_CUTOUT_MODEL.webgpu;
      const wanted = backend === 'webgpu' ? gpuModel : DEFAULT_CUTOUT_MODEL.wasm;
      if (choice !== 'fast' && backend === 'wasm' && !config.modelOverride) {
        const what = choice === 'hq' ? 'High quality' : 'Fast GPU';
        notes.push(`The ${what} model needs WebGPU, so the Fast model was used.`);
      }
      let spec = getModel(config.modelOverride ?? wanted);
      // Hard rule: GPU-only models (High quality, Fast GPU) never run on the CPU path.
      if (!spec.backends.includes(backend)) spec = getModel(DEFAULT_CUTOUT_MODEL[backend]);
      const ortVersion: string = (runtime!.ort.env.versions as { web?: string } | undefined)?.web ?? 'unknown';
      const testKey = `${spec.id}|${spec.sha256.slice(0, 8)}|${adapter}|ort-${ortVersion}`;
      if (backend === 'webgpu' && config.selfTests[testKey] === 'fail') {
        notes.push('WebGPU gave wrong results on this device before, so WASM is used.');
        continue;
      }
      const tl = performance.now();
      const bytes = await loadModelBytes(spec, (p) => progress(id, { phase: 'download', what: 'cutout', ...p }));
      timings.modelLoadMs = performance.now() - tl;
      progress(id, { phase: 'init', backend, modelId: spec.id });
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
        progress(id, { phase: 'selftest', backend, modelId: spec.id });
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
  progress(id, { phase: 'infer', backend: info.backend, modelId: spec.id });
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
  const { width, height } = req.image;
  const t0 = performance.now();
  try {
    const blob = await exportPngStrips(req.image, { data: req.mask, width: req.maskWidth, height: req.maskHeight }, req.mode, req.color);
    return { blob, width, height, timings: { exportMs: performance.now() - t0 } };
  } catch (e) {
    const err = classifyError(e);
    if (err.kind === 'unknown') throw new AppError('too-large', `This photo (${width} x ${height}) could not be exported here: ${err.message}`);
    throw e;
  } finally {
    req.image.close();
  }
}

function refine(req: Extract<ToWorker, { type: 'refine' }>): RefineResult {
  const t0 = performance.now();
  const { width: w, height: h } = req.image;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(req.image, 0, 0);
  req.image.close();
  const guide = ctx.getImageData(0, 0, w, h).data;
  const m = resizeMask({ data: req.mask, width: req.maskWidth, height: req.maskHeight }, w, h);
  const mask = refineMask(m.data, guide, w, h);
  return { mask, width: w, height: h, timings: { refineMs: performance.now() - t0 } };
}

// ---------------------------------------------------------------------------------------
// Region selection (MobileSAM). The encoder runs once per photo and its embedding stays
// here; the small decoder runs on the CPU for every stroke change.

interface Sam {
  encoder: InferenceSession;
  decoder: InferenceSession;
  backend: Backend;
  notes: string[];
  records: Record<string, SelfTestOutcome>;
}
let sam: Sam | null = null;
let samLoading: Promise<Sam> | null = null;
let embedding: { key: string; data: Float32Array } | null = null;

/** RGBA to HWC float RGB 0..255, the Acly encoder's input format. */
function rgbaToHWC(rgba: Uint8ClampedArray): Float32Array {
  const n = rgba.length / 4;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    out[i * 3] = rgba[i * 4]!;
    out[i * 3 + 1] = rgba[i * 4 + 1]!;
    out[i * 3 + 2] = rgba[i * 4 + 2]!;
  }
  return out;
}

async function runEncoder(session: InferenceSession, hwc: Float32Array, w: number, h: number): Promise<Float32Array> {
  const { ort } = runtime!;
  const input = new ort.Tensor('float32', hwc, [h, w, 3]);
  let out: InferenceSession.OnnxValueMapType | undefined;
  try {
    out = await session.run({ input_image: input });
    const t = out.image_embeddings as Tensor;
    const data = (t.location === 'cpu' ? t.data : await t.getData()) as Float32Array;
    return new Float32Array(data); // own copy, the tensor is disposed below
  } finally {
    input.dispose();
    if (out) for (const v of Object.values(out)) (v as Tensor).dispose();
  }
}

async function samSelfTest(session: InferenceSession): Promise<{ ok: boolean; reason?: string }> {
  const rgba = selfTestImage(1024);
  const emb = await runEncoder(session, rgbaToHWC(rgba), 1024, 1024);
  const ref = SAM_ENCODER.selfTest.channelMeans;
  const hw = 64 * 64;
  let diff = 0;
  for (let c = 0; c < 256; c++) {
    let sum = 0;
    for (let i = 0; i < hw; i++) {
      const v = emb[c * hw + i]!;
      if (!Number.isFinite(v)) return { ok: false, reason: 'output contains NaN or Infinity' };
      sum += v;
    }
    diff += Math.abs(sum / hw - ref[c]!);
  }
  diff /= 256;
  return diff <= SAM_ENCODER.selfTest.maxMeanAbsDiff
    ? { ok: true }
    : { ok: false, reason: `output differs from reference (${diff.toFixed(3)})` };
}

async function ensureSam(id: number, timings: Timings): Promise<Sam> {
  if (sam) return sam;
  if (samLoading) return samLoading;
  samLoading = (async (): Promise<Sam> => {
    runtime ??= await loadOrt(config.flavor, (p) => progress(id, { phase: 'download', what: 'engine', ...p }));
    const t0 = performance.now();
    // One progress bar for both files.
    const total = SAM_ENCODER.bytes + SAM_DECODER.bytes;
    const encBytes = await loadModelBytes(SAM_ENCODER, (p) =>
      progress(id, { phase: 'download', what: 'selection', loaded: p.loaded, total, cached: p.cached }),
    );
    const decBytes = await loadModelBytes(SAM_DECODER, (p) =>
      progress(id, { phase: 'download', what: 'selection', loaded: SAM_ENCODER.bytes + p.loaded, total, cached: p.cached }),
    );
    timings.samLoadMs = performance.now() - t0;
    const notes: string[] = [];
    const records: Record<string, SelfTestOutcome> = {};
    const decoder = await createSession('wasm', decBytes);

    let encoder: InferenceSession | null = null;
    let backend: Backend = 'wasm';
    if (config.pref !== 'wasm' && config.flavor === 'webgpu') {
      const adapter = await getAdapter();
      const ortVersion: string = (runtime!.ort.env.versions as { web?: string } | undefined)?.web ?? 'unknown';
      const key = `${SAM_ENCODER.id}|${SAM_ENCODER.sha256.slice(0, 8)}|${adapter}|ort-${ortVersion}`;
      if (adapter && config.selfTests[key] !== 'fail') {
        try {
          progress(id, { phase: 'init', backend: 'webgpu', modelId: SAM_ENCODER.id });
          const s = await createSession('webgpu', encBytes);
          let ok = config.selfTests[key] === 'pass';
          if (!ok) {
            progress(id, { phase: 'selftest', backend: 'webgpu', modelId: SAM_ENCODER.id });
            const tt = performance.now();
            const r = await samSelfTest(s);
            timings.samSelfTestMs = performance.now() - tt;
            records[key] = r.ok ? 'pass' : 'fail';
            ok = r.ok;
            if (!r.ok) notes.push(`WebGPU gave wrong results for the selection model (${r.reason}), using WASM.`);
          }
          if (ok) {
            encoder = s;
            backend = 'webgpu';
          } else await s.release();
        } catch (e) {
          notes.push(`WebGPU could not load the selection model (${classifyError(e).message}), using WASM.`);
        }
      }
    }
    encoder ??= await createSession('wasm', encBytes);
    sam = { encoder, decoder, backend, notes, records };
    return sam;
  })();
  try {
    return await samLoading;
  } finally {
    samLoading = null;
  }
}

async function samEncode(id: number, image: ImageBitmap, key: string): Promise<SamEncodeResult> {
  const timings: Timings = {};
  const s = await ensureSam(id, timings);
  if (embedding?.key === key) {
    image.close();
    return { cached: true, backend: s.backend, timings, selfTestRecords: s.records, notes: s.notes };
  }
  progress(id, { phase: 'encode', backend: s.backend });
  const { width: w, height: h } = image;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  image.close();
  const hwc = rgbaToHWC(ctx.getImageData(0, 0, w, h).data);
  const t = performance.now();
  embedding = { key, data: await runEncoder(s.encoder, hwc, w, h) };
  timings.encoderMs = performance.now() - t;
  return { cached: false, backend: s.backend, timings, selfTestRecords: s.records, notes: s.notes };
}

async function samDecode(req: Extract<ToWorker, { type: 'sam-decode' }>): Promise<SamDecodeResult> {
  if (!sam || !embedding || embedding.key !== req.key) throw new AppError('unknown', 'The photo was not analyzed yet.');
  const { ort } = runtime!;
  const f = req.frame;
  const t0 = performance.now();
  const feeds = {
    image_embeddings: new ort.Tensor('float32', embedding.data, [1, 256, 64, 64]),
    point_coords: new ort.Tensor('float32', req.coords, [1, req.count, 2]),
    point_labels: new ort.Tensor('float32', req.labels, [1, req.count]),
    mask_input: new ort.Tensor('float32', new Float32Array(SAM_LOWRES * SAM_LOWRES), [1, 1, SAM_LOWRES, SAM_LOWRES]),
    has_mask_input: new ort.Tensor('float32', new Float32Array([0]), [1]),
    orig_im_size: new ort.Tensor('float32', new Float32Array([f.h, f.w]), [2]),
  };
  const out = await sam.decoder.run(feeds);
  const t1 = performance.now();
  const iou = out.iou_predictions!.data as Float32Array;
  const low = out.low_res_masks!.data as Float32Array;
  const order = [0, 1, 2, 3].sort((a, b) => iou[b]! - iou[a]!).slice(0, 3);
  const candidates = order.map((index) => ({
    index,
    iou: iou[index]!,
    mask: lowResToMask(low, f, f.w, f.h, index * SAM_LOWRES * SAM_LOWRES),
  }));
  for (const v of Object.values(out)) (v as Tensor).dispose();
  return { candidates, timings: { decoderMs: t1 - t0, maskMapMs: performance.now() - t1 } };
}

scope.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'init':
        config = {
          flavor: msg.flavor,
          pref: msg.pref,
          modelOverride: msg.modelOverride,
          selfTests: msg.selfTests ?? {},
          cutoutChoice: msg.cutoutChoice,
        };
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
      case 'refine': {
        const r = refine(msg);
        post({ id: msg.id, kind: 'ok', result: r }, [r.mask.buffer]);
        break;
      }
      case 'sam-encode': {
        const r = await samEncode(msg.id, msg.image, msg.key);
        post({ id: msg.id, kind: 'ok', result: r });
        break;
      }
      case 'sam-decode': {
        const r = await samDecode(msg);
        post({ id: msg.id, kind: 'ok', result: r }, r.candidates.map((c) => c.mask.buffer));
        break;
      }
    }
  } catch (e) {
    post({ id: msg.id, kind: 'error', error: classifyError(e) });
  }
};
