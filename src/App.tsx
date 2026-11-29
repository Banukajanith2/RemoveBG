import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_CUTOUT_MODEL, GPU_FAST_MODEL, HQ_MODEL, SAM_ENCODER, getModel } from './models/manifest';
import { InferenceClient, WorkerFailure, chooseFlavor } from './state/client';
import { baseName, decodeFile, fullCopy, hexToRgb, modelInputCopy, type SourceImage } from './state/image';
import {
  NO_CLEANUP,
  applyAction,
  applyCleanup,
  commit,
  finalAlpha,
  newHistory,
  redo,
  reset,
  undo,
  type Cleanup,
  type EditState,
  type History,
  type Region,
} from './state/edits';
import { imageToSam, samFrame } from './core/geometry/sam';
import { estimatedPercent, expectedMs, recordMs, stepKey } from './state/estimates';
import { buildPrompts, eraseStrokes, type Stroke } from './core/strokes/strokes';
import { fragmentation, looksFragmented } from './core/mask/ops';
import type { AlphaMode, Mask } from './core/mask/upscale';
import type { Pt } from './core/geometry/view';
import { BeforeAfter } from './ui/BeforeAfter';
import { PageDrop, Pickers } from './ui/Pickers';
import { HeroDeco, StickerRow } from './ui/HeroDeco';
import { CutoutSettings, ModeTabs, PerfReadout, RefineToggle, SidebarInfo, type Mode, type ModelChoice } from './ui/Panels';
import { RegionEditor, type Tool } from './ui/RegionEditor';
import { RegionPanel, type Candidate } from './ui/RegionPanel';
import { SiteFooter, SiteHeader } from './ui/Chrome';
import type { BackendInfo, BackendPref, Progress, SelfTestOutcome, Timings, WorkerError } from './worker/protocol';

export type Status =
  | { kind: 'idle' }
  | { kind: 'loaded' }
  | { kind: 'downloading'; loaded: number; total: number; what: 'cutout' | 'selection' }
  | { kind: 'preparing'; label: string }
  /** One continuous, time-estimated step: starting the model, the first-time GPU check, the run. */
  | { kind: 'running'; label: string; started: number; expected: number; key: string; checked?: boolean }
  | { kind: 'ready' }
  | { kind: 'selecting' }
  | { kind: 'exporting' }
  | { kind: 'exported'; width: number; height: number; file: string }
  | { kind: 'error'; message: string };

const params = new URLSearchParams(location.search);
const SHOW_PERF = import.meta.env.DEV || params.has('perf');
const MODEL_OVERRIDE = params.get('model') ?? undefined;
const PREF_KEY = 'removebg.backend';
const MODEL_KEY = 'removebg.model';
const REFINE_KEY = 'removebg.refine';
/** Edge refinement runs at this long side at most (guided filter cost grows with pixels). */
const REFINE_MAX = 2048;
const SELFTEST_KEY = 'removebg.selftests';
const PALETTE = ['#ff6b6b', '#4dabf7', '#ffd43b', '#69db7c', '#da77f2', '#ffa94d'];
const CANDIDATE_COLOR = '#a98bff';

function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStore(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage blocked: the choice just is not remembered
  }
}

function loadSelfTests(): Record<string, SelfTestOutcome> {
  try {
    const v = JSON.parse(readStore(SELFTEST_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, SelfTestOutcome>) : {};
  } catch {
    return {};
  }
}

function saveSelfTests(records: Record<string, SelfTestOutcome>) {
  if (Object.keys(records).length) writeStore(SELFTEST_KEY, JSON.stringify({ ...loadSelfTests(), ...records }));
}

/** Phones get no backend choice: Auto picks the GPU when it works, else the CPU. */
const IS_PHONE = typeof matchMedia !== 'undefined' && matchMedia('(max-width: 700px)').matches;

function initialPref(): BackendPref {
  const q = params.get('backend') ?? (IS_PHONE ? 'auto' : readStore(PREF_KEY));
  return q === 'auto' || q === 'wasm' || q === 'webgpu' ? q : 'auto';
}

function initialModel(): ModelChoice {
  const v = readStore(MODEL_KEY);
  return v === 'fast-gpu' || v === 'hq' ? v : 'fast';
}

/** True when the browser offers a WebGPU adapter (checked once). */
async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown | null> } }).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}

function explain(e: unknown): Extract<Status, { kind: 'error' }> {
  const err: WorkerError = e instanceof WorkerFailure ? e.error : { kind: 'unknown', message: String(e) };
  console.error(err);
  switch (err.kind) {
    case 'memory':
      return {
        kind: 'error',
        message: 'Your browser ran out of memory. Close other tabs, try a smaller image, or switch the backend to CPU in Settings.',
      };
    case 'network':
      return { kind: 'error', message: "Couldn't download the model. Check your connection and try again. Your photo was not sent anywhere." };
    case 'integrity':
      return { kind: 'error', message: 'The model file looked damaged, so it was not used. Please try again.' };
    case 'too-large':
      return { kind: 'error', message: 'This image is bigger than this browser can export in one piece.' };
    case 'unsupported':
      return { kind: 'error', message: "This browser can't run the model. Try a recent Chrome, Edge, Firefox or Safari." };
    default:
      return { kind: 'error', message: `Something went wrong: ${err.message}` };
  }
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function readMemory(): Promise<string | null> {
  const perf = performance as unknown as {
    measureUserAgentSpecificMemory?: () => Promise<{ bytes: number }>;
    memory?: { usedJSHeapSize: number };
  };
  try {
    if (self.crossOriginIsolated && perf.measureUserAgentSpecificMemory) {
      const r = await perf.measureUserAgentSpecificMemory();
      return `${(r.bytes / 1e6).toFixed(0)} MB (page total)`;
    }
  } catch {
    // not allowed here
  }
  return perf.memory ? `${(perf.memory.usedJSHeapSize / 1e6).toFixed(0)} MB (JS heap)` : null;
}

export function App() {
  const [image, setImage] = useState<SourceImage | null>(null);
  const [imageKey, setImageKey] = useState(0);
  const [cutout, setCutout] = useState<Mask | null>(null);
  const [hist, setHist] = useState<History>(newHistory());
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [pref, setPref] = useState<BackendPref>(initialPref);
  const [model, setModel] = useState<ModelChoice>(initialModel);
  const [info, setInfo] = useState<BackendInfo | null>(null);
  const [timings, setTimings] = useState<Timings>({});
  const [memory, setMemory] = useState<string | null>(null);
  const [color, setColor] = useState('#ffffff');
  const [refineOn, setRefineOn] = useState(() => readStore(REFINE_KEY) === '1');
  const [refined, setRefined] = useState<{ source: Mask; result: Mask } | null>(null);
  const [runs, setRuns] = useState(0);
  const [mode, setMode] = useState<Mode>('cutout');
  const [gpu, setGpu] = useState<boolean | null>(null);
  // Region selection
  const [samPhase, setSamPhase] = useState<'idle' | 'loading' | 'ready'>('idle');
  const [samNotes, setSamNotes] = useState<string[]>([]);
  const [tool, setTool] = useState<Tool>('include');
  const [brush, setBrush] = useState(18);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [picked, setPicked] = useState(0);
  const [cleanup, setCleanup] = useState<Cleanup>(NO_CLEANUP);
  const [decodes, setDecodes] = useState(0);
  const clientRef = useRef<InferenceClient | null>(null);
  const runId = useRef(0);
  const decodeSeq = useRef(0);
  const regionSeq = useRef(0);
  const encodedKey = useRef<string | null>(null);

  const present: EditState = hist.present;
  const frame = useMemo(() => (image ? samFrame(image.width, image.height) : null), [image]);
  const final = useMemo(() => (frame ? finalAlpha(present, cutout, frame.w, frame.h) : null), [present, cutout, frame]);
  const candRaw = candidates[picked]?.mask ?? null;
  const candidate = useMemo(() => (candRaw ? applyCleanup(candRaw, cleanup) : null), [candRaw, cleanup]);
  const fragmented = useMemo(() => (candRaw ? looksFragmented(fragmentation(candRaw)) : false), [candRaw]);
  const samKey = `img-${imageKey}`;

  const getClient = useCallback(async () => {
    if (!clientRef.current) {
      const c = new InferenceClient();
      const selfTests = loadSelfTests();
      const webgpuModel = MODEL_OVERRIDE ?? (model === 'hq' ? HQ_MODEL : model === 'fast-gpu' ? GPU_FAST_MODEL : DEFAULT_CUTOUT_MODEL.webgpu);
      const knownFail = Object.entries(selfTests).some(([k, v]) => k.startsWith(webgpuModel + '|') && v === 'fail');
      await c.call({
        type: 'init',
        flavor: await chooseFlavor(pref, knownFail),
        pref,
        modelOverride: MODEL_OVERRIDE,
        selfTests,
        cutoutChoice: model,
      });
      clientRef.current = c;
    }
    return clientRef.current;
  }, [pref, model]);

  useEffect(() => () => clientRef.current?.terminate(), []);

  // Without WebGPU the GPU-only models cannot run: fall back to Fast and grey them out.
  useEffect(() => {
    void hasWebGpu().then((ok) => {
      setGpu(ok);
      if (!ok) setModel((m) => (m === 'fast' ? m : 'fast'));
    });
  }, []);

  /** A new worker loses the cached embedding, so selection needs a fresh analysis. */
  const dropClient = () => {
    clientRef.current?.terminate();
    clientRef.current = null;
    encodedKey.current = null;
    setSamPhase('idle');
    setInfo(null);
  };

  /** Remembers how long the whole timed step took (without the one-time check) for next time. */
  const statusRef = useRef(status);
  statusRef.current = status;
  const recordTotal = (t: Timings) => {
    const s = statusRef.current;
    if (s.kind !== 'running' || !s.key || s.checked || t.selfTestMs || t.samSelfTestMs) return;
    recordMs(s.key, performance.now() - s.started);
  };

  const onProgress = (p: Progress) => {
    if (p.phase === 'download') {
      if (!p.cached) setStatus({ kind: 'downloading', loaded: p.loaded, total: p.total, what: p.what ?? 'cutout' });
    } else if (p.phase === 'init') {
      const key = stepKey(p.modelId, p.backend, 'total');
      setStatus({ kind: 'running', label: 'Starting the model', started: performance.now(), expected: expectedMs(key), key });
    } else if (p.phase === 'selftest') {
      // The one-time GPU check adds its own expected time to the same progress bar.
      const extra = expectedMs(stepKey(p.modelId, p.backend, 'selftest'));
      setStatus((s) =>
        s.kind === 'running'
          ? { ...s, label: 'Checking that WebGPU gives correct results (first time only)', expected: s.expected + extra, checked: true }
          : { kind: 'running', label: 'Checking WebGPU (first time only)', started: performance.now(), expected: extra, key: '' },
      );
    } else if (p.phase === 'encode' || p.phase === 'infer') {
      const modelId = p.phase === 'encode' ? SAM_ENCODER.id : p.modelId;
      const label =
        p.phase === 'encode'
          ? 'Analyzing the photo for selection (once per photo)'
          : modelId === HQ_MODEL
            ? 'Removing the background in high quality'
            : 'Removing the background';
      setStatus((s) =>
        s.kind === 'running'
          ? { ...s, label }
          : { kind: 'running', label, started: performance.now(), expected: expectedMs(stepKey(modelId, p.backend)), key: '' },
      );
    }
    else if (p.phase === 'export') setStatus({ kind: 'exporting' });
  };

  // ---- Auto cut-out ----------------------------------------------------------------
  const removeBackground = async (img: SourceImage, force = false) => {
    if (cutout && !present.useCutout && !force) {
      setHist((h) => commit(h, { ...h.present, useCutout: true }));
      setStatus({ kind: 'ready' });
      setRuns((n) => n + 1);
      return;
    }
    const id = ++runId.current;
    const t0 = performance.now();
    try {
      const client = await getClient();
      setStatus({ kind: 'preparing', label: 'Loading the model' });
      const spec = getModel(MODEL_OVERRIDE ?? DEFAULT_CUTOUT_MODEL.wasm); // all cut-out models take 1024x1024
      const small = await modelInputCopy(img.bitmap, spec.input.width, spec.input.height);
      const r = await client.call({ type: 'cutout', image: small }, [small], onProgress);
      if (id !== runId.current) return; // a newer photo replaced this one
      setCutout({ data: r.mask, width: r.width, height: r.height });
      setHist((h) => (h.present.useCutout ? h : commit(h, { ...h.present, useCutout: true })));
      setInfo(r.info);
      saveSelfTests(r.info.selfTestRecords);
      recordMs(stepKey(r.info.modelId, r.info.backend), r.timings.inferMs);
      recordMs(stepKey(r.info.modelId, r.info.backend, 'selftest'), r.timings.selfTestMs);
      recordTotal(r.timings);
      setTimings((t) => ({ ...t, ...r.timings, totalMs: performance.now() - t0 }));
      setStatus({ kind: 'ready' });
      setRuns((n) => n + 1);
      if (SHOW_PERF) setMemory(await readMemory());
    } catch (e) {
      if (id === runId.current) setStatus(explain(e));
    }
  };

  // ---- Photo lifecycle -------------------------------------------------------------
  const resetPhotoState = () => {
    setCutout(null);
    setHist(newHistory());
    setRefined(null);
    setStrokes([]);
    setCandidates([]);
    setCleanup(NO_CLEANUP);
    regionSeq.current = 0;
    encodedKey.current = null;
    setSamPhase('idle');
  };

  const onFile = async (file: File) => {
    let img: SourceImage;
    try {
      img = await decodeFile(file);
    } catch {
      setStatus({ kind: 'error', message: "This file couldn't be opened as an image. Try a JPG, PNG or WebP." });
      return;
    }
    runId.current++;
    image?.bitmap.close();
    resetPhotoState();
    setImage(img);
    setImageKey((k) => k + 1);
    setMode('cutout');
    setStatus({ kind: 'loaded' });
  };

  const clear = () => {
    runId.current++;
    image?.bitmap.close();
    resetPhotoState();
    setImage(null);
    setStatus({ kind: 'idle' });
  };

  const onPref = (p: BackendPref) => {
    setPref(p);
    writeStore(PREF_KEY, p);
    if (p === 'wasm' && model !== 'fast') {
      setModel('fast');
      writeStore(MODEL_KEY, 'fast');
    }
    dropClient();
  };

  const onModel = (m: ModelChoice) => {
    setModel(m);
    writeStore(MODEL_KEY, m);
    dropClient();
  };

  // ---- Region selection ------------------------------------------------------------
  const ensureEncoded = useCallback(async () => {
    if (!image || !frame) return false;
    if (encodedKey.current === samKey) return true;
    setSamPhase('loading');
    try {
      const client = await getClient();
      setStatus({ kind: 'preparing', label: 'Loading the selection model' });
      const small = await createImageBitmap(image.bitmap, { resizeWidth: frame.w, resizeHeight: frame.h, resizeQuality: 'high' });
      const r = await client.call({ type: 'sam-encode', image: small, key: samKey }, [small], onProgress);
      saveSelfTests(r.selfTestRecords);
      recordMs(stepKey(SAM_ENCODER.id, r.backend), r.timings.encoderMs);
      recordMs(stepKey(SAM_ENCODER.id, 'webgpu', 'selftest'), r.timings.samSelfTestMs);
      recordTotal(r.timings);
      setSamNotes(r.notes);
      setTimings((t) => ({ ...t, ...r.timings }));
      encodedKey.current = samKey;
      setSamPhase('ready');
      setStatus({ kind: 'selecting' });
      return true;
    } catch (e) {
      setSamPhase('idle');
      setStatus(explain(e));
      return false;
    }
  }, [image, frame, samKey, getClient]);

  const onMode = (m: Mode) => {
    setMode(m);
    if (m === 'regions') void ensureEncoded();
    else if (status.kind === 'selecting') setStatus(final ? { kind: 'ready' } : { kind: 'loaded' });
  };

  const decode = async (next: Stroke[]) => {
    const seq = ++decodeSeq.current;
    if (!next.length || !frame) {
      setCandidates([]);
      return;
    }
    if (!(await ensureEncoded())) return;
    try {
      const prompts = buildPrompts(next, (p) => imageToSam(p, frame));
      const r = await (await getClient()).call(
        { type: 'sam-decode', key: samKey, coords: prompts.coords, labels: prompts.labels, count: prompts.count, frame },
        [prompts.coords.buffer, prompts.labels.buffer],
      );
      if (seq !== decodeSeq.current) return; // a newer stroke is on its way
      setCandidates(r.candidates.map((c) => ({ iou: c.iou, mask: { data: c.mask, width: frame.w, height: frame.h } })));
      setPicked(0);
      setTimings((t) => ({ ...t, ...r.timings }));
      setDecodes((n) => n + 1);
    } catch (e) {
      setStatus(explain(e));
    }
  };

  const setStrokesAndDecode = (next: Stroke[]) => {
    setStrokes(next);
    void decode(next);
  };

  const onStroke = (s: Stroke) => setStrokesAndDecode([...strokes, s]);
  const onErase = (path: Pt[], radius: number) => setStrokesAndDecode(eraseStrokes(strokes, path, radius));
  const clearStrokes = () => {
    setStrokesAndDecode([]);
    setCleanup(NO_CLEANUP);
  };

  const confirmRegion = () => {
    if (!candidate) return;
    const n = ++regionSeq.current;
    const region: Region = { id: n, name: `Region ${n}`, color: PALETTE[(n - 1) % PALETTE.length]!, mask: candidate, visible: true };
    setHist((h) => commit(h, { ...h.present, regions: [...h.present.regions, region] }));
    clearStrokes();
  };

  const toggleRegion = (id: number) =>
    setHist((h) => commit(h, { ...h.present, regions: h.present.regions.map((r) => (r.id === id ? { ...r, visible: !r.visible } : r)) }));
  const deleteRegion = (id: number) =>
    setHist((h) => commit(h, { ...h.present, regions: h.present.regions.filter((r) => r.id !== id) }));

  const act = (kind: 'remove' | 'keep') => {
    if (!frame) return;
    setHist((h) => commit(h, applyAction(h.present, kind, frame.w, frame.h)));
    setStatus({ kind: 'selecting' });
  };

  const onUndo = () => {
    if (strokes.length) setStrokesAndDecode(strokes.slice(0, -1));
    else setHist(undo);
  };
  const onRedo = () => setHist(redo);
  const onReset = () => {
    setHist(reset);
    clearStrokes();
  };

  // Keyboard shortcuts for the region tools.
  useEffect(() => {
    if (!image || mode !== 'regions') return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && (t as HTMLInputElement).type === 'text'))) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) onRedo();
        else onUndo();
      } else if (mod && k === 'y') {
        e.preventDefault();
        onRedo();
      } else if (mod) return;
      else if (k === 'b') setTool('include');
      else if (k === 'x') setTool((v) => (v === 'include' ? 'exclude' : 'include'));
      else if (k === 'e') setTool('erase');
      else if (k === '[') setBrush((b) => Math.max(4, b - 4));
      else if (k === ']') setBrush((b) => Math.min(60, b + 4));
      else if (k === 'enter' && candidate) confirmRegion();
      else if (k === 'escape' && strokes.length) clearStrokes();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- Refine edges ----------------------------------------------------------------
  const computeRefined = useCallback(
    async (source: Mask): Promise<Mask | null> => {
      if (!image) return null;
      const s = Math.min(1, REFINE_MAX / Math.max(image.width, image.height));
      const w = Math.max(1, Math.round(image.width * s));
      const h = Math.max(1, Math.round(image.height * s));
      const guide = await createImageBitmap(image.bitmap, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
      const m = source.data.slice();
      const r = await (await getClient()).call(
        { type: 'refine', image: guide, mask: m, maskWidth: source.width, maskHeight: source.height },
        [guide, m.buffer],
      );
      const result: Mask = { data: r.mask, width: r.width, height: r.height };
      setRefined({ source, result });
      setTimings((t) => ({ ...t, ...r.timings }));
      return result;
    },
    [image, getClient],
  );

  useEffect(() => {
    if (refineOn && final && refined?.source !== final) void computeRefined(final).catch((e) => setStatus(explain(e)));
  }, [refineOn, final, refined, computeRefined]);

  const shown = refineOn && final && refined?.source === final ? refined.result : final;

  const onRefine = (on: boolean) => {
    setRefineOn(on);
    writeStore(REFINE_KEY, on ? '1' : '0');
  };

  // ---- Export ----------------------------------------------------------------------
  const exportAs = async (alphaMode: AlphaMode) => {
    if (!image || !final) return;
    try {
      const client = await getClient();
      const out = refineOn ? (refined?.source === final ? refined.result : await computeRefined(final)) ?? final : final;
      const copy = await fullCopy(image.bitmap);
      const m = out.data.slice();
      const r = await client.call(
        {
          type: 'export',
          image: copy,
          mask: m,
          maskWidth: out.width,
          maskHeight: out.height,
          mode: alphaMode,
          color: hexToRgb(color),
        },
        [copy, m.buffer],
        onProgress,
      );
      const suffix = alphaMode === 'cutout' ? 'cutout' : alphaMode === 'mask' ? 'mask' : color.slice(1);
      const file = `${baseName(image.name)}-${suffix}.png`;
      download(r.blob, file);
      setTimings((t) => ({ ...t, ...r.timings }));
      setStatus({ kind: 'exported', width: r.width, height: r.height, file });
    } catch (e) {
      setStatus(explain(e));
    }
  };

  const busy = ['preparing', 'downloading', 'running', 'exporting'].includes(status.kind);
  const onPickError = (message: string) => setStatus({ kind: 'error', message });
  const showRunButton = mode === 'cutout' && !present.useCutout;
  const sidebarInfo = mode === 'regions' && info ? { ...info, notes: [...info.notes, ...samNotes] } : info;

  return (
    <div className="app" data-state={status.kind} data-runs={runs} data-decodes={decodes} data-mode={mode}>
      <PageDrop onFile={onFile} />
      {!image && <HeroDeco />}
      <SiteHeader current="home" />

      <main className={image ? 'main-work' : 'main-home'}>
        {!image ? (
          <section className="hero">
            <StickerRow />
            <h1>
              Backgrounds out.
              <br />
              <span className="accent">Privacy in.</span>
            </h1>
            <p className="lead">Drop, paste, or pick a photo. It is cut out right here in your browser and never uploaded.</p>
            <Pickers onFile={onFile} onError={onPickError} />
            <StatusLine status={status} />
          </section>
        ) : (
          <section className="work">
            <Pickers onFile={onFile} onError={onPickError} size="small" />
            <div className="card split" style={{ '--aspect': image.width / image.height } as React.CSSProperties}>
              <div className="card-main">
                <div className="card-stage">
                  {mode === 'cutout' ? (
                    <BeforeAfter image={image} mask={shown} />
                  ) : (
                    <RegionEditor
                      image={image}
                      alpha={final}
                      regions={present.regions}
                      candidate={candidate}
                      candidateColor={CANDIDATE_COLOR}
                      strokes={strokes}
                      tool={tool}
                      brush={brush}
                      disabled={busy || samPhase !== 'ready'}
                      onStroke={onStroke}
                      onErase={onErase}
                    />
                  )}
                  {busy && <BusyOverlay status={status} />}
                </div>
                <div className="card-bar">
                  {showRunButton ? (
                    <button type="button" className="pill solid grow" onClick={() => removeBackground(image)} disabled={busy}>
                      Remove background
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="pill solid grow pill-two"
                      onClick={() => exportAs('cutout')}
                      disabled={busy || !final}
                      aria-label={`Download full quality PNG, ${image.width} x ${image.height}`}
                    >
                      <span>Download full quality</span>
                      <span className="pill-sub">
                        {image.width} x {image.height} PNG, same as your photo
                      </span>
                    </button>
                  )}
                  {final && (
                    <>
                      <button type="button" className="round" onClick={() => exportAs('mask')} disabled={busy} aria-label="Download mask" title="Download mask">
                        <MaskIcon />
                      </button>
                      <label className="round swatch" title="Background color" style={{ '--swatch': color } as React.CSSProperties}>
                        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Background color" disabled={busy} />
                      </label>
                      <button type="button" className="round" onClick={() => exportAs('solid')} disabled={busy} aria-label="Download with color" title="Download with the chosen background color">
                        <FillIcon />
                      </button>
                    </>
                  )}
                  {mode === 'cutout' && present.useCutout && (
                    <button type="button" className="round" onClick={() => removeBackground(image, true)} disabled={busy} aria-label="Run again" title="Run again with the current settings">
                      <RedoIcon />
                    </button>
                  )}
                  <button type="button" className="round" onClick={clear} aria-label="Close photo" title="Close photo">
                    <CloseIcon />
                  </button>
                </div>
              </div>
              <aside className="settings" aria-label="Settings">
                <ModeTabs mode={mode} onMode={onMode} disabled={busy} />
                {mode === 'cutout' ? (
                  <CutoutSettings pref={pref} onPref={onPref} model={model} onModel={onModel} disabled={busy} gpu={gpu} showBackend={!IS_PHONE} />
                ) : (
                  <RegionPanel
                    image={image}
                    phase={samPhase}
                    tool={tool}
                    onTool={setTool}
                    brush={brush}
                    onBrush={setBrush}
                    hasStrokes={strokes.length > 0}
                    candidates={candidates}
                    picked={picked}
                    onPick={setPicked}
                    candidateColor={CANDIDATE_COLOR}
                    fragmented={fragmented}
                    cleanup={cleanup}
                    onCleanup={setCleanup}
                    onConfirm={confirmRegion}
                    onClearStrokes={clearStrokes}
                    regions={present.regions}
                    onToggleRegion={toggleRegion}
                    onDeleteRegion={deleteRegion}
                    onRemove={() => act('remove')}
                    onKeep={() => act('keep')}
                    canUndo={hist.past.length > 0 || strokes.length > 0}
                    canRedo={hist.future.length > 0}
                    onUndo={onUndo}
                    onRedo={onRedo}
                    onReset={onReset}
                    disabled={busy}
                  />
                )}
                <RefineToggle on={refineOn} onChange={onRefine} disabled={busy} />
                <SidebarInfo info={sidebarInfo} hint={!busy && <StatusLine status={status} />} />
              </aside>
            </div>
            <p className="meta" data-testid="image-size">
              {image.name}, {image.width} x {image.height}. Every download keeps this exact size, nothing is downscaled.
            </p>
            {present.actions.length > 0 && (
              <p className="meta" data-testid="applied">
                Applied: {present.actions.map((a) => a.label).join(', ')}
              </p>
            )}
          </section>
        )}

        {SHOW_PERF && Object.keys(timings).length > 0 && (
          <div className="panels">
            <PerfReadout timings={timings} memory={memory} />
          </div>
        )}
      </main>

      <SiteFooter />
    </div>
  );
}

function BusyOverlay({ status }: { status: Status }) {
  const timed = status.kind === 'running';
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!timed) return;
    const id = setInterval(() => setNow(performance.now()), 150);
    return () => clearInterval(id);
  }, [timed, status]);

  let label = 'Working';
  let pct: number | null = null;
  let foot: string | null = null;
  if (status.kind === 'downloading') {
    pct = status.total ? Math.floor((status.loaded / status.total) * 100) : 0;
    const what = status.what === 'selection' ? 'the selection model' : 'the model';
    label = `Downloading ${what}, ${(status.loaded / 1e6).toFixed(1)} of ${(status.total / 1e6).toFixed(1)} MB`;
    foot = 'Downloaded once, then cached on your device.';
  } else if (status.kind === 'preparing') label = status.label;
  else if (status.kind === 'running') label = status.label;
  else if (status.kind === 'exporting') label = 'Preparing your full-size download';
  if (timed) {
    const s = status as { started: number; expected: number };
    const elapsed = now - s.started;
    pct = estimatedPercent(elapsed, s.expected);
    const left = Math.ceil((s.expected - elapsed) / 1000);
    foot = left > 0 ? `Estimated, about ${left} s left` : 'Estimated, almost done';
  }
  return (
    <div className="busy" role="status" aria-live="polite" data-testid="busy">
      <div className="busy-box">
        {pct !== null ? (
          <div className="pct" data-testid="busy-percent">
            {pct}%
          </div>
        ) : (
          <div className="spinner" aria-hidden="true" />
        )}
        <p>{label}...</p>
        {pct !== null && (
          <progress max={100} value={pct} aria-label={`${label}, ${pct}%`}>
            {pct}%
          </progress>
        )}
        {foot && <p className="small muted">{foot}</p>}
      </div>
    </div>
  );
}

function StatusLine({ status }: { status: Status }) {
  let body: React.ReactNode = null;
  if (status.kind === 'loaded') body = <p className="muted">Pick your settings, then press Remove background.</p>;
  else if (status.kind === 'ready') body = <p>Done. Drag across the photo to compare.</p>;
  else if (status.kind === 'exported')
    body = (
      <p data-testid="exported">
        Saved {status.file} ({status.width} x {status.height}).
      </p>
    );
  else if (status.kind === 'error')
    body = (
      <p className="error" role="alert">
        {status.message}
      </p>
    );
  return (
    <div className="status" aria-live="polite">
      {body}
    </div>
  );
}

const svgProps = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

function MaskIcon() {
  return (
    <svg {...svgProps}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" />
    </svg>
  );
}
function FillIcon() {
  return (
    <svg {...svgProps}>
      <path d="M12 3v12m0 0-4-4m4 4 4-4" />
      <path d="M4 21h16" />
    </svg>
  );
}
function RedoIcon() {
  return (
    <svg {...svgProps}>
      <path d="M20 11a8 8 0 1 0-2.3 5.7" />
      <path d="M20 4v7h-7" />
    </svg>
  );
}
function CloseIcon() {
  return (
    <svg {...svgProps}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

