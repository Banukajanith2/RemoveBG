import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { SourceImage } from '../state/image';

export interface MaskData {
  data: Uint8Array;
  width: number;
  height: number;
}

/** A canvas holding the mask as alpha, at mask resolution. Scaled by drawImage (bilinear). */
function maskToCanvas(mask: MaskData): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = mask.width;
  c.height = mask.height;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(mask.width, mask.height);
  for (let i = 0; i < mask.data.length; i++) img.data[i * 4 + 3] = mask.data[i]!;
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Original on the left, result on the right, with a draggable split.
 * The preview is rendered at display resolution only. Export uses the original pixels.
 */
export function BeforeAfter({ image, mask }: { image: SourceImage; mask: MaskData | null }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [split, setSplit] = useState(50);
  const [px, setPx] = useState({ w: 0, h: 0 });
  const maskCanvas = useMemo(() => (mask ? maskToCanvas(mask) : null), [mask]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const r = el.getBoundingClientRect();
      setPx({ w: Math.max(1, Math.round(r.width * dpr)), h: Math.max(1, Math.round(r.height * dpr)) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const result = useMemo(() => {
    if (!maskCanvas || px.w < 2) return null;
    const c = document.createElement('canvas');
    c.width = px.w;
    c.height = px.h;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image.bitmap, 0, 0, px.w, px.h);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(maskCanvas, 0, 0, px.w, px.h);
    return c;
  }, [maskCanvas, px, image]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || px.w < 2) return;
    c.width = px.w;
    c.height = px.h;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, px.w, px.h);
    if (!result) {
      ctx.drawImage(image.bitmap, 0, 0, px.w, px.h);
      return;
    }
    const x = Math.round((split / 100) * px.w);
    ctx.drawImage(result, 0, 0);
    if (x > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, x, px.h);
      ctx.clip();
      ctx.clearRect(0, 0, x, px.h);
      ctx.drawImage(image.bitmap, 0, 0, px.w, px.h);
      ctx.restore();
    }
  }, [px, result, split, image]);

  const onPointer = (e: PointerEvent<HTMLDivElement>) => {
    if (!result || (e.type === 'pointermove' && e.buttons !== 1)) return;
    const r = e.currentTarget.getBoundingClientRect();
    setSplit(Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)));
  };

  return (
    <div className="viewer">
      <div
        ref={wrapRef}
        className="stage checker"
        style={{ aspectRatio: `${image.width} / ${image.height}`, width: '100%' }}
        onPointerDown={onPointer}
        onPointerMove={onPointer}
      >
        <canvas ref={canvasRef} aria-label={mask ? 'Before and after preview' : 'Original image'} role="img" />
        {result && (
          <>
            <div className="split-line" style={{ left: `${split}%` }} aria-hidden="true" />
            <span className="tag tag-left">Original</span>
            <span className="tag tag-right">Result</span>
          </>
        )}
      </div>
      {result && (
        <label className="split-control">
          <span>Before / after</span>
          <input type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))} />
        </label>
      )}
    </div>
  );
}
