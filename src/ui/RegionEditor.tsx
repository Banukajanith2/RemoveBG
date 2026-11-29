// Region selection canvas: photo with zoom and pan, live brush strokes, confirmed regions,
// and the current candidate with a marching-ants outline. Input coordinates go through
// screenToImage, so strokes are stored in original image pixels.

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { clampView, fitView, screenToImage, zoomAt, type Pt, type View } from '../core/geometry/view';
import type { Mask } from '../core/mask/upscale';
import type { Stroke } from '../core/strokes/strokes';
import type { Region } from '../state/edits';
import type { SourceImage } from '../state/image';
import { alphaCanvas, antsCanvas, tintCanvas } from './maskCanvas';

export type Tool = 'include' | 'exclude' | 'erase';

/** Opacity of the original over removed (transparent) parts. */
const GHOST = 0.15;
const INCLUDE = 'rgba(64, 214, 120, 0.55)';
const EXCLUDE = 'rgba(255, 92, 92, 0.6)';
const reduceMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface RegionEditorProps {
  image: SourceImage;
  /** Current final alpha (work resolution), to darken what is already removed. */
  alpha: Mask | null;
  regions: Region[];
  candidate: Mask | null;
  candidateColor: string;
  strokes: Stroke[];
  tool: Tool;
  /** Brush radius in screen (CSS) pixels. */
  brush: number;
  disabled?: boolean;
  onStroke: (s: Stroke) => void;
  onErase: (path: Pt[], radius: number) => void;
}

export function RegionEditor(props: RegionEditorProps) {
  const { image, alpha, regions, candidate, candidateColor, strokes, tool, brush, disabled, onStroke, onErase } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const fitted = useRef(false);
  const live = useRef<{ pts: Pt[]; label: 0 | 1; erase: boolean } | null>(null);
  const pointers = useRef(new Map<number, Pt>());
  const pinch = useRef<{ dist: number; mid: Pt } | null>(null);
  const pan = useRef<Pt | null>(null);
  const [space, setSpace] = useState(false);
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [tick, setTick] = useState(0);

  const alphaLayer = useMemo(() => (alpha ? alphaCanvas(alpha) : null), [alpha]);
  const layerRef = useRef<HTMLCanvasElement | null>(null);
  const regionTints = useMemo(() => regions.filter((r) => r.visible).map((r) => tintCanvas(r.mask, r.color, 0.38)), [regions]);
  const candTint = useMemo(() => (candidate ? tintCanvas(candidate, candidateColor, 0.42) : null), [candidate, candidateColor]);
  const ants = useMemo(() => (candidate ? antsCanvas(candidate) : null), [candidate]);

  // Size and initial fit.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: r.width, h: r.height });
      if (!fitted.current && r.width > 0) {
        fitted.current = true;
        setView(fitView(image.width, image.height, r.width, r.height));
      } else {
        setView((v) => clampView(v, image.width, image.height, r.width, r.height));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [image]);

  const fit = useCallback(() => setView(fitView(image.width, image.height, size.w, size.h)), [image, size]);
  const zoomBy = useCallback(
    (factor: number, at?: Pt) => {
      setView((v) => {
        const minS = fitView(image.width, image.height, size.w, size.h).scale * 0.5;
        const z = zoomAt(v, factor, at ?? { x: size.w / 2, y: size.h / 2 }, minS, 16);
        return clampView(z, image.width, image.height, size.w, size.h);
      });
    },
    [image, size],
  );

  // Marching ants animation.
  useEffect(() => {
    if (!ants || reduceMotion()) return;
    let phase = 0;
    const id = setInterval(() => {
      phase = (phase + 1) % 8;
      ants.paint(phase);
      setTick((t) => t + 1);
    }, 140);
    return () => clearInterval(id);
  }, [ants]);

  // Draw.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || size.w < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(size.w * dpr);
    const H = Math.round(size.h * dpr);
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const s = view.scale * dpr;
    ctx.setTransform(s, 0, 0, s, view.x * dpr, view.y * dpr);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (alphaLayer) {
      // Removed parts are transparent (checkerboard shows through), with a faint ghost of
      // the original so they can still be seen and selected.
      ctx.globalAlpha = GHOST;
      ctx.drawImage(image.bitmap, 0, 0, image.width, image.height);
      ctx.globalAlpha = 1;
      const layer = (layerRef.current ??= document.createElement('canvas'));
      if (layer.width !== W || layer.height !== H) {
        layer.width = W;
        layer.height = H;
      }
      const lctx = layer.getContext('2d')!;
      lctx.setTransform(1, 0, 0, 1, 0, 0);
      lctx.globalCompositeOperation = 'source-over';
      lctx.clearRect(0, 0, W, H);
      lctx.setTransform(s, 0, 0, s, view.x * dpr, view.y * dpr);
      lctx.imageSmoothingEnabled = true;
      lctx.imageSmoothingQuality = 'high';
      lctx.drawImage(image.bitmap, 0, 0, image.width, image.height);
      lctx.globalCompositeOperation = 'destination-in';
      lctx.drawImage(alphaLayer, 0, 0, image.width, image.height);
      lctx.globalCompositeOperation = 'source-over';
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(layer, 0, 0);
      ctx.setTransform(s, 0, 0, s, view.x * dpr, view.y * dpr);
    } else {
      ctx.drawImage(image.bitmap, 0, 0, image.width, image.height);
    }
    for (const t of regionTints) ctx.drawImage(t, 0, 0, image.width, image.height);
    if (candTint) ctx.drawImage(candTint, 0, 0, image.width, image.height);
    if (ants) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(ants.canvas, 0, 0, image.width, image.height);
      ctx.imageSmoothingEnabled = true;
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const drawPath = (pts: Pt[], radius: number, color: string) => {
      if (!pts.length) return;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = radius * 2;
      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0]!.x, pts[0]!.y, radius, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      ctx.beginPath();
      ctx.moveTo(pts[0]!.x, pts[0]!.y);
      for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
      ctx.stroke();
    };
    for (const st of strokes) drawPath(st.points, st.radius, st.label ? INCLUDE : EXCLUDE);
    const l = live.current;
    if (l) drawPath(l.pts, brush / view.scale, l.erase ? 'rgba(255,255,255,0.35)' : l.label ? INCLUDE : EXCLUDE);
    // Brush cursor in screen space.
    if (cursor && !pan.current && !space) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      ctx.arc(cursor.x, cursor.y, brush, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.beginPath();
      ctx.arc(cursor.x, cursor.y, brush + 1.5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, [image, size, view, alphaLayer, regionTints, candTint, ants, strokes, brush, cursor, tick, space]);

  // Wheel zoom (non-passive so the page does not scroll).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), { x: e.clientX - r.left, y: e.clientY - r.top });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomBy]);

  // Space to pan.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        setSpace(true);
      }
    };
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpace(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size === 2) {
      // Second finger: switch to pinch, drop the stroke in progress.
      live.current = null;
      const [a, b] = [...pointers.current.values()] as [Pt, Pt];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      return;
    }
    if (e.button === 1 || space) {
      pan.current = p;
      return;
    }
    if (e.button !== 0 && e.button !== 2) return;
    const negative = tool === 'exclude' || e.button === 2 || e.altKey || e.shiftKey;
    live.current = { pts: [screenToImage(p, viewRef.current)], label: negative ? 0 : 1, erase: tool === 'erase' };
    setTick((t) => t + 1);
  };

  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    const p = local(e);
    setCursor(e.pointerType === 'mouse' ? p : null);
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, p);
    if (pinch.current && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()] as [Pt, Pt];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const prev = pinch.current;
      setView((v) => {
        const minS = fitView(image.width, image.height, size.w, size.h).scale * 0.5;
        const z = zoomAt(v, dist / prev.dist, mid, minS, 16);
        return clampView({ ...z, x: z.x + mid.x - prev.mid.x, y: z.y + mid.y - prev.mid.y }, image.width, image.height, size.w, size.h);
      });
      pinch.current = { dist, mid };
      return;
    }
    if (pan.current) {
      const d = { x: p.x - pan.current.x, y: p.y - pan.current.y };
      pan.current = p;
      setView((v) => clampView({ ...v, x: v.x + d.x, y: v.y + d.y }, image.width, image.height, size.w, size.h));
      return;
    }
    const l = live.current;
    if (l) {
      const ip = screenToImage(p, viewRef.current);
      const last = l.pts[l.pts.length - 1]!;
      if (Math.hypot(ip.x - last.x, ip.y - last.y) * viewRef.current.scale >= 2) {
        l.pts.push(ip);
        setTick((t) => t + 1);
      }
    }
  };

  const onUp = (e: RPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pan.current && pointers.current.size === 0) pan.current = null;
    const l = live.current;
    live.current = null;
    if (!l || e.type === 'pointercancel') return setTick((t) => t + 1);
    const radius = brush / viewRef.current.scale;
    if (l.erase) onErase(l.pts, radius);
    else onStroke({ points: l.pts, label: l.label, radius });
  };

  const cursorStyle = space || pan.current ? 'grab' : 'none';
  return (
    <div className="editor">
      <div
        ref={wrapRef}
        className="editor-stage checker"
        style={{ aspectRatio: `${image.width} / ${image.height}`, cursor: disabled ? 'progress' : cursorStyle }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => setCursor(null)}
        onContextMenu={(e) => e.preventDefault()}
        data-testid="region-editor"
      >
        <canvas ref={canvasRef} role="img" aria-label="Photo for region selection. Paint over an area to select it." />
      </div>
      <div className="zoom-controls" role="group" aria-label="Zoom">
        <button type="button" className="round small" onClick={() => zoomBy(1.25)} aria-label="Zoom in" title="Zoom in">
          +
        </button>
        <button type="button" className="round small" onClick={() => zoomBy(0.8)} aria-label="Zoom out" title="Zoom out">
          −
        </button>
        <button type="button" className="round small" onClick={fit} aria-label="Fit to view" title="Fit to view (0)">
          ⤢
        </button>
      </div>
    </div>
  );
}
