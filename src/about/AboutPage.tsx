import { DEFAULT_CUTOUT_MODEL, GPU_FAST_MODEL, HQ_MODEL, MODELS, SAM_DECODER, SAM_ENCODER, SOURCES } from '../models/manifest';
import { REPO_URL, SiteFooter, SiteHeader } from '../ui/Chrome';

const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
const strip = (u: string) => u.replace('https://', '');

const COMPARE: [string, string, string][] = [
  ['Where photos are processed', 'On your device', 'On a company server'],
  ['Photo uploaded', 'Never', 'Yes'],
  ['Price', 'Free', 'Often credits or a subscription'],
  ['Full resolution download', 'Yes, same size as your photo', 'Often paid'],
  ['Account needed', 'No', 'Often'],
  ['Works offline', 'After the first visit (coming soon)', 'No'],
  ['Tracking or analytics', 'None', 'Usually'],
];

export function AboutPage() {
  const shipped = new Set([...Object.values(DEFAULT_CUTOUT_MODEL), GPU_FAST_MODEL, HQ_MODEL]);
  return (
    <div className="app">
      <SiteHeader current="about" />
      <main className="doc">
        <section className="doc-hero">
          <h1>
            Private by design,
            <br />
            <span className="accent">not by promise.</span>
          </h1>
          <p className="lead">
            removebg cuts the background out of your photos with an AI model that runs inside your browser. Your photo is
            never uploaded, stored, or sent anywhere, and there is nothing to sign up for.
          </p>
          <a className="pill solid" href={import.meta.env.BASE_URL}>
            Remove a background
          </a>
        </section>

        <section>
          <h2>How it works</h2>
          <ol className="steps">
            <li>
              <strong>Pick a photo.</strong> It is decoded in your browser, rotation included. The original stays untouched
              in memory.
            </li>
            <li>
              <strong>The model runs on your device.</strong> On first use the model (about 47 MB, or 45 MB more for
              region selection) is downloaded once from this site and cached. It runs with WebGPU when your graphics chip passes a quick correctness check, otherwise on
              the CPU with WebAssembly.
            </li>
            <li>
              <strong>Download at full size.</strong> The cut-out mask is scaled up to your photo's exact size and applied to
              the original pixels, so a 4000 x 3000 photo comes back as a 4000 x 3000 PNG.
            </li>
          </ol>
        </section>

        <section>
          <h2>How it compares</h2>
          <div className="table-wrap">
            <table className="compare">
              <thead>
                <tr>
                  <th scope="col">
                    <span className="visually-hidden">Feature</span>
                  </th>
                  <th scope="col">removebg</th>
                  <th scope="col">Typical online removers</th>
                </tr>
              </thead>
              <tbody>
                {COMPARE.map(([k, us, them]) => (
                  <tr key={k}>
                    <th scope="row">{k}</th>
                    <td className="us">{us}</td>
                    <td>{them}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section>
          <h2>Privacy, checked</h2>
          <p>
            The page loads nothing from other sites: no fonts, no analytics, no ads. A strict Content Security Policy only
            allows connections to this site, and automated tests confirm that no request ever carries image data and that a
            cached model is never downloaded again. The full source code is{' '}
            <a href={REPO_URL} target="_blank" rel="noreferrer noopener">
              on GitHub
            </a>
            .
          </p>
        </section>

        <section>
          <h2>Models and licenses</h2>
          <div className="table-wrap">
            <table className="compare licenses">
              <thead>
                <tr>
                  <th scope="col">Component</th>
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
                      <th scope="row">
                        {m.label}
                        <div className="muted small">{m.changes}</div>
                      </th>
                      <td>{m.license}</td>
                      <td>{mb(m.bytes)}</td>
                      <td className="small">
                        <a href={m.upstream} rel="noreferrer noopener" target="_blank">
                          {strip(m.upstream)}
                        </a>
                        {src && <div className="muted">converted from {strip(src.url)}</div>}
                      </td>
                    </tr>
                  );
                })}
                {[SAM_ENCODER, SAM_DECODER].map((m) => (
                  <tr key={m.id}>
                    <th scope="row">
                      {m.label}
                      <div className="muted small">
                        For Select regions. {m.changes} Published by {m.publisher}.
                      </div>
                    </th>
                    <td>{m.license}</td>
                    <td>{mb(m.bytes)}</td>
                    <td className="small">
                      <a href={m.upstream} rel="noreferrer noopener" target="_blank">
                        {strip(m.upstream)}
                      </a>
                      <div className="muted">file from {strip(m.url).split('/resolve/')[0]}</div>
                    </td>
                  </tr>
                ))}
                <tr>
                  <th scope="row">onnxruntime-web 1.31.1 (inference engine)</th>
                  <td>MIT</td>
                  <td>15 to 29 MB</td>
                  <td className="small">github.com/microsoft/onnxruntime</td>
                </tr>
                <tr>
                  <th scope="row">React 19</th>
                  <td>MIT</td>
                  <td>small</td>
                  <td className="small">github.com/facebook/react</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
