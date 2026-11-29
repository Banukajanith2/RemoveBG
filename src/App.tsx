import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_CUTOUT_MODEL, getModel } from './models/manifest';
import { InferenceClient, WorkerFailure, chooseFlavor } from './state/client';
import { baseName, decodeFile, fullCopy, hexToRgb, modelInputCopy, type SourceImage } from './state/image';
import { BeforeAfter, type MaskData } from './ui/BeforeAfter';
import { PageDrop, Pickers } from './ui/Pickers';
import { AboutLicenses, PerfReadout, Settings } from './ui/Panels';
import type { AlphaMode } from './core/mask/upscale';
import type { BackendInfo, BackendPref, Progress, SelfTestOutcome, Timings, WorkerError } from './worker/protocol';

export type Status =
  | { kind: 'idle' }
  | { kind: 'loaded' }
  | { kind: 'downloading'; loaded: number; total: number }
  | { kind: 'preparing'; label: string }
  | { kind: 'running' }
  | { kind: 'ready' }
  | { kind: 'exporting' }
  | { kind: 'exported'; width: number; height: number; file: string }
  | { kind: 'error'; message: string };

const REPO_URL = 'https://github.com/Banukajanith2/RemoveBG';
const AUTHOR_URL = 'https://github.com/Banukajanith2';
const params = new URLSearchParams(location.search);
const SHOW_PERF = import.meta.env.DEV || params.has('perf');
const MODEL_OVERRIDE = params.get('model') ?? undefined;
const PREF_KEY = 'removebg.backend';
const SELFTEST_KEY = 'removebg.selftests';

function loadSelfTests(): Record<string, SelfTestOutcome> {
  try {
    const v = JSON.parse(localStorage.getItem(SELFTEST_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, SelfTestOutcome>) : {};
  } catch {
    return {};
  }
}

function saveSelfTests(records: Record<string, SelfTestOutcome>) {
  if (!Object.keys(records).length) return;
  try {
    localStorage.setItem(SELFTEST_KEY, JSON.stringify({ ...loadSelfTests(), ...records }));
  } catch {
    // storage blocked: the self-test simply runs again next time
  }
}

function initialPref(): BackendPref {
  const q = params.get('backend');
  if (q === 'auto' || q === 'wasm' || q === 'webgpu') return q;
  try {
    const v = localStorage.getItem(PREF_KEY);
    if (v === 'auto' || v === 'wasm' || v === 'webgpu') return v;
  } catch {
    // storage blocked, use the default
  }
  return 'auto';
}

function explain(e: unknown): Extract<Status, { kind: 'error' }> {
  const err: WorkerError = e instanceof WorkerFailure ? e.error : { kind: 'unknown', message: String(e) };
  console.error(err);
  switch (err.kind) {
    case 'memory':
      return {
        kind: 'error',
        message: 'Your browser ran out of memory. Close other tabs, try a smaller image, or switch the backend to WASM in Settings.',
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
  const [mask, setMask] = useState<MaskData | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [pref, setPref] = useState<BackendPref>(initialPref);
  const [info, setInfo] = useState<BackendInfo | null>(null);
  const [timings, setTimings] = useState<Timings>({});
  const [memory, setMemory] = useState<string | null>(null);
  const [color, setColor] = useState('#ffffff');
  const [oversize, setOversize] = useState<{ width: number; height: number } | null>(null);
  const [runs, setRuns] = useState(0);
  const clientRef = useRef<InferenceClient | null>(null);
  const runId = useRef(0);

  const getClient = useCallback(async () => {
    if (!clientRef.current) {
      const c = new InferenceClient();
      const selfTests = loadSelfTests();
      const webgpuModel = MODEL_OVERRIDE ?? DEFAULT_CUTOUT_MODEL.webgpu;
      const knownFail = Object.entries(selfTests).some(([k, v]) => k.startsWith(webgpuModel + '|') && v === 'fail');
      await c.call({ type: 'init', flavor: await chooseFlavor(pref, knownFail), pref, modelOverride: MODEL_OVERRIDE, selfTests });
      clientRef.current = c;
    }
    return clientRef.current;
  }, [pref]);

  useEffect(() => () => clientRef.current?.terminate(), []);

  const onProgress = (p: Progress) => {
    if (p.phase === 'download') {
      if (!p.cached) setStatus({ kind: 'downloading', loaded: p.loaded, total: p.total });
    } else if (p.phase === 'init') setStatus({ kind: 'preparing', label: `Starting ${p.backend === 'webgpu' ? 'WebGPU' : 'WASM'}` });
    else if (p.phase === 'selftest') setStatus({ kind: 'preparing', label: 'Checking WebGPU results' });
    else if (p.phase === 'infer') setStatus({ kind: 'running' });
    else if (p.phase === 'export') setStatus({ kind: 'exporting' });
  };

  const removeBackground = async (img: SourceImage) => {
    const id = ++runId.current;
    const t0 = performance.now();
    try {
      const client = await getClient();
      setStatus({ kind: 'preparing', label: 'Loading the model' });
      const spec = getModel(MODEL_OVERRIDE ?? DEFAULT_CUTOUT_MODEL.wasm);
      const small = await modelInputCopy(img.bitmap, spec.input.width, spec.input.height);
      const r = await client.call({ type: 'cutout', image: small }, [small], onProgress);
      if (id !== runId.current) return; // a newer photo replaced this one
      setMask({ data: r.mask, width: r.width, height: r.height });
      setInfo(r.info);
      saveSelfTests(r.info.selfTestRecords);
      setTimings({ ...r.timings, totalMs: performance.now() - t0 });
      setStatus({ kind: 'ready' });
      setRuns((n) => n + 1);
      if (SHOW_PERF) setMemory(await readMemory());
    } catch (e) {
      if (id === runId.current) setStatus(explain(e));
    }
  };

  const onFile = async (file: File) => {
    let img: SourceImage;
    try {
      img = await decodeFile(file);
    } catch {
      setStatus({ kind: 'error', message: "This file couldn't be opened as an image. Try a JPG, PNG or WebP." });
      return;
    }
    image?.bitmap.close();
    setImage(img);
    setMask(null);
    setOversize(null);
    setStatus({ kind: 'loaded' });
    try {
      const p = await (await getClient()).call({ type: 'probe', width: img.width, height: img.height });
      if (!p.fits) setOversize(p.maxSupported);
    } catch {
      // probe is advisory only
    }
    await removeBackground(img);
  };

  const onPref = (p: BackendPref) => {
    setPref(p);
    try {
      localStorage.setItem(PREF_KEY, p);
    } catch {
      // ignore
    }
    clientRef.current?.terminate();
    clientRef.current = null;
    setInfo(null);
  };

  const clear = () => {
    runId.current++;
    image?.bitmap.close();
    setImage(null);
    setMask(null);
    setOversize(null);
    setStatus({ kind: 'idle' });
  };

  const exportAs = async (mode: AlphaMode) => {
    if (!image || !mask) return;
    try {
      const client = await getClient();
      const copy = await fullCopy(image.bitmap);
      const m = mask.data.slice();
      const r = await client.call(
        {
          type: 'export',
          image: copy,
          mask: m,
          maskWidth: mask.width,
          maskHeight: mask.height,
          mode,
          color: hexToRgb(color),
          ...(oversize ?? {}),
        },
        [copy, m.buffer],
        onProgress,
      );
      const suffix = mode === 'cutout' ? 'cutout' : mode === 'mask' ? 'mask' : color.slice(1);
      const file = `${baseName(image.name)}-${suffix}.png`;
      download(r.blob, file);
      setTimings((t) => ({ ...t, ...r.timings }));
      setStatus({ kind: 'exported', width: r.width, height: r.height, file });
    } catch (e) {
      setStatus(explain(e));
    }
  };

  const busy = ['loaded', 'preparing', 'downloading', 'running', 'exporting'].includes(status.kind);
  const onPickError = (message: string) => setStatus({ kind: 'error', message });

  return (
    <div className="app" data-state={status.kind} data-runs={runs}>
      <PageDrop onFile={onFile} />
      <header className="top">
        <a className="wordmark" href="./" aria-label="RemoveBG home">
          remove<span>bg</span>
        </a>
        <div className="top-right">
          <span className="badge" title="Nothing is uploaded">
            <LockIcon /> On-device
          </span>
          <a className="icon-link" href={REPO_URL} target="_blank" rel="noreferrer noopener" aria-label="Source code on GitHub" title="Source code on GitHub">
            <GitHubMark />
          </a>
        </div>
      </header>

      <main>
        {!image ? (
          <section className="hero">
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
            <div className="card" style={{ width: `min(100%, 880px, calc(62vh * ${image.width / image.height}))` }}>
              <div className="card-stage">
                <BeforeAfter image={image} mask={mask} />
                {busy && <BusyOverlay status={status} />}
              </div>
              <div className="card-bar">
                <button type="button" className="pill solid grow" onClick={() => exportAs('cutout')} disabled={!mask || busy} aria-label="Download PNG">
                  Download<span className="hide-sm"> PNG</span>
                </button>
                <button type="button" className="round" onClick={() => exportAs('mask')} disabled={!mask || busy} aria-label="Download mask" title="Download mask">
                  <MaskIcon />
                </button>
                <label className="round swatch" title="Background color" style={{ '--swatch': color } as React.CSSProperties}>
                  <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Background color" disabled={!mask || busy} />
                </label>
                <button type="button" className="round" onClick={() => exportAs('solid')} disabled={!mask || busy} aria-label="Download with color" title="Download with the chosen background color">
                  <FillIcon />
                </button>
                <button type="button" className="round" onClick={clear} aria-label="Close photo" title="Close photo">
                  <CloseIcon />
                </button>
              </div>
            </div>
            <p className="meta" data-testid="image-size">
              {image.name}, {image.width} x {image.height}
            </p>
            {oversize && (
              <p className="note" role="alert">
                This image ({image.width} x {image.height}) is larger than this browser can export in one canvas. Downloads will be{' '}
                {oversize.width} x {oversize.height}, the largest size supported here.
              </p>
            )}
            {!busy && <StatusLine status={status} />}
          </section>
        )}

        <div className="panels">
          <Settings pref={pref} onPref={onPref} info={info} />
          <AboutLicenses />
          {SHOW_PERF && <PerfReadout timings={timings} memory={memory} />}
        </div>
      </main>

      <footer className="footer">
        <p>Your photos never leave this device. No uploads, no tracking.</p>
        <p>
          Built By{' '}
          <a href={AUTHOR_URL} target="_blank" rel="noreferrer noopener">
            Banuka Janith
          </a>
          <span aria-hidden="true"> · </span>
          <a href={REPO_URL} target="_blank" rel="noreferrer noopener">
            Source
          </a>
        </p>
      </footer>
    </div>
  );
}

function BusyOverlay({ status }: { status: Status }) {
  let label = 'Working';
  let pct: number | null = null;
  if (status.kind === 'downloading') {
    pct = status.total ? Math.round((status.loaded / status.total) * 100) : 0;
    label = `Downloading the model, ${(status.loaded / 1e6).toFixed(1)} of ${(status.total / 1e6).toFixed(1)} MB`;
  } else if (status.kind === 'preparing') label = status.label;
  else if (status.kind === 'running' || status.kind === 'loaded') label = 'Removing the background';
  else if (status.kind === 'exporting') label = 'Preparing your full-size download';
  return (
    <div className="busy" role="status" aria-live="polite">
      <div className="busy-box">
        <div className="spinner" aria-hidden="true" />
        <p>{label}...</p>
        {pct !== null && (
          <>
            <progress max={100} value={pct} aria-label="Model download progress">
              {pct}%
            </progress>
            <p className="small">Downloaded once, then cached on your device.</p>
          </>
        )}
      </div>
    </div>
  );
}

function StatusLine({ status }: { status: Status }) {
  let body: React.ReactNode = null;
  if (status.kind === 'ready') body = <p>Done. Drag across the image to compare before and after.</p>;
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

function LockIcon() {
  return (
    <svg {...svgProps} width={14} height={14}>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}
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
function CloseIcon() {
  return (
    <svg {...svgProps}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

/** GitHub mark, inline so the page makes no third-party request. */
function GitHubMark() {
  return (
    <svg viewBox="0 0 16 16" width="24" height="24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
      />
    </svg>
  );
}
