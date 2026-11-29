import { getModel } from '../models/manifest';
import type { BackendInfo, BackendPref, Timings } from '../worker/protocol';

interface Option<T extends string> {
  value: T;
  title: string;
  detail: string;
  disabled?: boolean;
}

export type ModelChoice = 'fast' | 'fast-gpu' | 'hq';

const MODEL_OPTIONS: Option<ModelChoice>[] = [
  { value: 'fast', title: 'Fast', detail: 'ISNet, 47 MB, GPU or CPU' },
  { value: 'fast-gpu', title: 'Fast GPU', detail: 'ISNet fp16, 90 MB, about 30% faster on GPU' },
  { value: 'hq', title: 'High quality', detail: 'BiRefNet lite, 123 MB, GPU only. Cleaner edges, slower' },
];

const BACKEND_OPTIONS: Option<BackendPref>[] = [
  { value: 'auto', title: 'Auto', detail: 'GPU if it works, else CPU' },
  { value: 'webgpu', title: 'GPU', detail: 'WebGPU' },
  { value: 'wasm', title: 'CPU', detail: 'WebAssembly' },
];

function OptionGroup<T extends string>({
  name,
  legend,
  options,
  value,
  onChange,
  disabled,
}: {
  name: string;
  legend: string;
  options: Option<T>[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean | undefined;
}) {
  return (
    <fieldset className="opt-group" disabled={disabled}>
      <legend>{legend}</legend>
      <div className="opt-grid">
        {options.map((o) => (
          <label key={o.value} className={`opt${o.disabled ? ' opt-disabled' : ''}`}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} disabled={o.disabled} onChange={() => onChange(o.value)} />
            <span className="opt-title">{o.title}</span>
            <span className="opt-detail">{o.detail}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export type Mode = 'cutout' | 'regions';

export function ModeTabs({ mode, onMode, disabled }: { mode: Mode; onMode: (m: Mode) => void; disabled?: boolean }) {
  return (
    <div className="mode-tabs" role="tablist" aria-label="Mode">
      {(
        [
          ['cutout', 'Auto cut-out'],
          ['regions', 'Select regions'],
        ] as const
      ).map(([m, label]) => (
        <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} onClick={() => onMode(m)} disabled={disabled}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Model and backend choice for the auto cut-out. */
export function CutoutSettings({
  pref,
  onPref,
  model,
  onModel,
  disabled,
  gpu,
  showBackend = true,
}: {
  pref: BackendPref;
  onPref: (p: BackendPref) => void;
  model: ModelChoice;
  onModel: (m: ModelChoice) => void;
  disabled?: boolean;
  /** WebGPU adapter available in this browser (null while checking). */
  gpu: boolean | null;
  /** Phones hide the backend choice and always use Auto. */
  showBackend?: boolean;
}) {
  const options = MODEL_OPTIONS.map((o) => {
    if (o.value === 'fast') return o;
    if (gpu === false) return { ...o, disabled: true, detail: 'Not available in this browser (no WebGPU)' };
    if (pref === 'wasm') return { ...o, disabled: true, detail: 'Needs the GPU backend' };
    return o;
  });
  return (
    <>
      <OptionGroup name="model" legend="Model" options={options} value={model} onChange={onModel} disabled={disabled} />
      {showBackend && <OptionGroup name="backend" legend="Backend" options={BACKEND_OPTIONS} value={pref} onChange={onPref} disabled={disabled} />}
    </>
  );
}

/** Bottom of the sidebar: status hint, which backend ran, and any fallback notes. */
export function SidebarInfo({ info, hint }: { info: BackendInfo | null; hint?: React.ReactNode }) {
  return (
    <div className="settings-info">
      {hint}
      {info && (
        <p className="active-line" id="model-help">
          Ran on <strong data-testid="active-backend">{info.backend === 'webgpu' ? 'WebGPU' : 'WASM'}</strong>
          {info.backend === 'wasm' && `, ${info.threads} thread${info.threads === 1 ? '' : 's'}`}
          {info.adapter && `, ${info.adapter}`}
          <span className="visually-hidden">, {getModel(info.modelId).label}</span>
        </p>
      )}
      {info && !info.crossOriginIsolated && (
        <p className="note small">This page is not cross-origin isolated, so the CPU path runs on a single thread (slower).</p>
      )}
      {info?.notes.map((n) => (
        <p className="note small" key={n}>
          {n}
        </p>
      ))}
    </div>
  );
}

export function PerfReadout({ timings, memory }: { timings: Timings; memory: string | null }) {
  const rows = Object.entries(timings);
  if (!rows.length && !memory) return null;
  return (
    <section className="perf" aria-label="Performance (dev)" data-testid="perf">
      <h2>Perf (dev)</h2>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd data-key={k}>{Math.round(v)} ms</dd>
          </div>
        ))}
        {memory && (
          <div>
            <dt>memory</dt>
            <dd>{memory}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

/** Edge refinement switch (off by default). */
export function RefineToggle({ on, onChange, disabled }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
      <span className="switch-track" aria-hidden="true" />
      <span className="switch-text">
        <span className="opt-title">Refine edges</span>
        <span className="opt-detail">Snaps the cut to edges in the photo. Slower, off by default.</span>
      </span>
    </label>
  );
}
