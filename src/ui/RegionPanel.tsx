import { useEffect, useRef } from 'react';
import type { Mask } from '../core/mask/upscale';
import type { Cleanup, Region } from '../state/edits';
import type { SourceImage } from '../state/image';
import type { Tool } from './RegionEditor';
import { tintCanvas } from './maskCanvas';

export interface Candidate {
  mask: Mask;
  iou: number;
}

function Thumb({ image, mask, color }: { image: SourceImage; mask: Mask; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const w = 120;
    const h = Math.max(1, Math.round((w * image.height) / image.width));
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(image.bitmap, 0, 0, w, h);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(tintCanvas(mask, color, 0.9), 0, 0, w, h);
  }, [image, mask, color]);
  return <canvas ref={ref} aria-hidden="true" />;
}

const TOOLS: { value: Tool; title: string; detail: string }[] = [
  { value: 'include', title: 'Select', detail: 'this area' },
  { value: 'exclude', title: 'Exclude', detail: 'not this' },
  { value: 'erase', title: 'Eraser', detail: 'fix strokes' },
];

export interface RegionPanelProps {
  image: SourceImage;
  phase: 'idle' | 'loading' | 'ready';
  tool: Tool;
  onTool: (t: Tool) => void;
  brush: number;
  onBrush: (n: number) => void;
  hasStrokes: boolean;
  candidates: Candidate[];
  picked: number;
  onPick: (i: number) => void;
  candidateColor: string;
  fragmented: boolean;
  cleanup: Cleanup;
  onCleanup: (c: Cleanup) => void;
  onConfirm: () => void;
  onClearStrokes: () => void;
  regions: Region[];
  onToggleRegion: (id: number) => void;
  onDeleteRegion: (id: number) => void;
  onRemove: () => void;
  onKeep: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onReset: () => void;
  disabled?: boolean;
}

export function RegionPanel(p: RegionPanelProps) {
  const anyVisible = p.regions.some((r) => r.visible);
  const cand = p.candidates[p.picked];
  return (
    <div className="region-panel">
      <fieldset className="opt-group" disabled={p.disabled}>
        <legend>Brush</legend>
        <div className="opt-grid three">
          {TOOLS.map((t) => (
            <label key={t.value} className={`opt tool-${t.value}`}>
              <input type="radio" name="tool" value={t.value} checked={p.tool === t.value} onChange={() => p.onTool(t.value)} />
              <span className="opt-title">{t.title}</span>
              <span className="opt-detail">{t.detail}</span>
            </label>
          ))}
        </div>
        <label className="slider">
          <span>Size</span>
          <input type="range" min={4} max={60} value={p.brush} onChange={(e) => p.onBrush(Number(e.target.value))} />
          <output>{p.brush}</output>
        </label>
      </fieldset>

      {p.phase === 'ready' && !p.hasStrokes && !p.regions.length && (
        <p className="hint">Paint over an area to select it, for example the sky. Right click, or hold Alt, to paint "not this".</p>
      )}

      {p.candidates.length > 0 && (
        <section className="cands" aria-label="Detected area">
          <h3>Pick the best match</h3>
          <div className="cand-row" role="radiogroup" aria-label="Candidate selections">
            {p.candidates.map((c, i) => (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={i === p.picked}
                className={`cand${i === p.picked ? ' picked' : ''}`}
                onClick={() => p.onPick(i)}
                title={`Option ${i + 1}, confidence ${Math.round(c.iou * 100)}%`}
              >
                <Thumb image={p.image} mask={c.mask} color={p.candidateColor} />
                <span>{Math.round(Math.min(1, c.iou) * 100)}%</span>
              </button>
            ))}
          </div>
          {p.fragmented && (
            <p className="note small">
              This selection looks patchy. Large areas like sky can be hard: add more strokes, or use Fill holes and Remove
              small bits below.
            </p>
          )}
          <div className="sliders">
            <label className="slider">
              <span>Fill holes</span>
              <input
                type="range"
                min={0}
                max={50}
                value={Math.round(p.cleanup.fillHoles * 1000)}
                onChange={(e) => p.onCleanup({ ...p.cleanup, fillHoles: Number(e.target.value) / 1000 })}
              />
            </label>
            <label className="slider">
              <span>Remove small bits</span>
              <input
                type="range"
                min={0}
                max={20}
                value={Math.round(p.cleanup.minIsland * 1000)}
                onChange={(e) => p.onCleanup({ ...p.cleanup, minIsland: Number(e.target.value) / 1000 })}
              />
            </label>
            <label className="slider">
              <span>Feather</span>
              <input
                type="range"
                min={0}
                max={12}
                value={p.cleanup.feather}
                onChange={(e) => p.onCleanup({ ...p.cleanup, feather: Number(e.target.value) })}
              />
            </label>
          </div>
          <div className="row">
            <button type="button" className="pill solid grow" onClick={p.onConfirm} disabled={!cand || p.disabled}>
              Confirm region
            </button>
            <button type="button" className="pill outline" onClick={p.onClearStrokes}>
              Clear
            </button>
          </div>
        </section>
      )}

      {p.regions.length > 0 && (
        <section aria-label="Selected regions">
          <h3>Selected regions</h3>
          <ul className="regions">
            {p.regions.map((r) => (
              <li key={r.id}>
                <span className="dot" style={{ background: r.color }} aria-hidden="true" />
                <label className="region-name">
                  <input type="checkbox" checked={r.visible} onChange={() => p.onToggleRegion(r.id)} />
                  {r.name}
                </label>
                <button type="button" className="link-btn" onClick={() => p.onDeleteRegion(r.id)} aria-label={`Delete ${r.name}`}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
          <div className="row">
            <button type="button" className="pill solid grow" onClick={p.onRemove} disabled={!anyVisible || p.disabled}>
              Remove selected
            </button>
            <button type="button" className="pill outline grow" onClick={p.onKeep} disabled={!anyVisible || p.disabled}>
              Keep selected
            </button>
          </div>
        </section>
      )}

      <div className="history" role="group" aria-label="History">
        <button type="button" className="round small" onClick={p.onUndo} disabled={!p.canUndo} aria-label="Undo" title="Undo (Ctrl+Z)">
          ↶
        </button>
        <button type="button" className="round small" onClick={p.onRedo} disabled={!p.canRedo} aria-label="Redo" title="Redo (Ctrl+Shift+Z)">
          ↷
        </button>
        <button type="button" className="link-btn" onClick={p.onReset} disabled={!p.canUndo}>
          Reset all
        </button>
      </div>
    </div>
  );
}
