import { getModel } from '../models/manifest';
import type { BackendInfo, BackendPref, Timings } from '../worker/protocol';

interface Option<T extends string> {
  value: T;
  title: string;
  detail: string;
  disabled?: boolean;
}

const MODEL_OPTIONS: Option<'fast' | 'hq'>[] = [
  { value: 'fast', title: 'Fast', detail: 'ISNet, about 47 MB' },
  { value: 'hq', title: 'High quality', detail: 'BiRefNet lite, coming later', disabled: true },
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
  disabled?: boolean;
}) {
  return (
    <fieldset className="opt-group" disabled={disabled}>
      <legend>{legend}</legend>
      <div className="opt-grid">
        {options.map((o) => (
          <label key={o.value} className={`opt${o.disabled ? ' opt-disabled' : ''}`}>
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              disabled={o.disabled}
              onChange={() => onChange(o.value)}
            />
            <span className="opt-title">{o.title}</span>
            <span className="opt-detail">{o.detail}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Settings sidebar shown next to the photo. */
export function Settings({
  pref,
  onPref,
  info,
  disabled,
  hint,
}: {
  pref: BackendPref;
  onPref: (p: BackendPref) => void;
  info: BackendInfo | null;
  disabled?: boolean;
  hint?: React.ReactNode;
}) {
  return (
    <aside className="settings" aria-label="Settings">
      <h2>Settings</h2>
      <OptionGroup name="model" legend="Model" options={MODEL_OPTIONS} value="fast" onChange={() => {}} disabled={disabled} />
      <OptionGroup name="backend" legend="Backend" options={BACKEND_OPTIONS} value={pref} onChange={onPref} disabled={disabled} />
      <div className="settings-info">
        <p className="muted small" id="model-help">
          {info ? (
            <>
              Active: <strong data-testid="active-backend">{info.backend === 'webgpu' ? 'WebGPU' : 'WASM'}</strong>,{' '}
              {getModel(info.modelId).label}
              {info.backend === 'wasm' && `, ${info.threads} thread${info.threads === 1 ? '' : 's'}`}
              {info.adapter && ` (${info.adapter})`}.
            </>
          ) : (
            'The backend is picked when you remove a background.'
          )}
        </p>
        {info && !info.crossOriginIsolated && (
          <p className="note small">This page is not cross-origin isolated, so the CPU path runs on a single thread (slower).</p>
        )}
        {info?.notes.map((n) => (
          <p className="note small" key={n}>
            {n}
          </p>
        ))}
        {hint}
      </div>
    </aside>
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
