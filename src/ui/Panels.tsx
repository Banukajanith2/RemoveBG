import { getModel } from '../models/manifest';
import type { BackendInfo, BackendPref, Timings } from '../worker/protocol';

export function Settings({
  pref,
  onPref,
  info,
}: {
  pref: BackendPref;
  onPref: (p: BackendPref) => void;
  info: BackendInfo | null;
}) {
  return (
    <details className="panel" open>
      <summary>Settings</summary>
      <div className="panel-body">
        <label className="field">
          <span>Model</span>
          <select defaultValue="fast" aria-describedby="model-help">
            <option value="fast">Fast (ISNet)</option>
            <option value="hq" disabled>
              High quality (BiRefNet lite, coming later)
            </option>
          </select>
        </label>
        <label className="field">
          <span>Backend</span>
          <select value={pref} onChange={(e) => onPref(e.target.value as BackendPref)}>
            <option value="auto">Auto (WebGPU if it works, else WASM)</option>
            <option value="webgpu">WebGPU</option>
            <option value="wasm">WASM (CPU)</option>
          </select>
        </label>
        <p className="muted" id="model-help">
          {info ? (
            <>
              Active: <strong data-testid="active-backend">{info.backend === 'webgpu' ? 'WebGPU' : 'WASM'}</strong>,{' '}
              {getModel(info.modelId).label}
              {info.backend === 'wasm' && `, ${info.threads} thread${info.threads === 1 ? '' : 's'}`}
              {info.adapter && ` (${info.adapter})`}.
            </>
          ) : (
            'The backend is chosen when you first remove a background.'
          )}
        </p>
        {info && !info.crossOriginIsolated && (
          <p className="note">
            This page is not cross-origin isolated, so WASM runs on a single thread (slower). The hosting headers fix
            this.
          </p>
        )}
        {info?.notes.map((n) => (
          <p className="note" key={n}>
            {n}
          </p>
        ))}
      </div>
    </details>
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
