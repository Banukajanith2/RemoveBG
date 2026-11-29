import { DEFAULT_CUTOUT_MODEL, MODELS, SOURCES, getModel } from '../models/manifest';
import type { BackendInfo, BackendPref, Timings } from '../worker/protocol';

const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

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
    <details className="panel">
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

export function AboutLicenses() {
  const shipped = new Set(Object.values(DEFAULT_CUTOUT_MODEL));
  return (
    <details className="panel">
      <summary>About / Licenses</summary>
      <div className="panel-body">
        <p>
          Everything runs on your device. Your photos are never uploaded, stored, or sent anywhere. Models are
          downloaded once from this site and cached in your browser.
        </p>
        <table className="licenses">
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">License</th>
              <th scope="col">Size</th>
              <th scope="col">Source</th>
            </tr>
          </thead>
          <tbody>
            {MODELS.filter((m) => shipped.has(m.id)).map((m) => {
              const src = m.origin.kind === 'built' ? SOURCES.find((s) => s.id === (m.origin as { from: string }).from) : null;
              return (
                <tr key={m.id}>
                  <td>
                    {m.label}
                    <div className="muted small">{m.changes}</div>
                  </td>
                  <td>{m.license}</td>
                  <td>{mb(m.bytes)}</td>
                  <td className="small">
                    <a href={m.upstream} rel="noreferrer noopener" target="_blank">
                      {m.upstream.replace('https://', '')}
                    </a>
                    {src && <div className="muted">converted from {src.url.replace('https://', '')}</div>}
                  </td>
                </tr>
              );
            })}
            <tr>
              <td>onnxruntime-web 1.31.1 (inference engine)</td>
              <td>MIT</td>
              <td>15 to 29 MB</td>
              <td className="small">github.com/microsoft/onnxruntime</td>
            </tr>
            <tr>
              <td>React 19</td>
              <td>MIT</td>
              <td>small</td>
              <td className="small">github.com/facebook/react</td>
            </tr>
          </tbody>
        </table>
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
