// Composes the final image at full size: draws the ORIGINAL image, then applies the
// upscaled mask strip by strip. Works with OffscreenCanvas (worker) or a DOM canvas.

import { applyMaskToStrip, axisMap, type AlphaMode, type Mask } from '../mask/upscale';
import { stripRows } from './size';

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

export function composeInto(
  ctx: Ctx2D,
  image: CanvasImageSource,
  width: number,
  height: number,
  mask: Mask,
  mode: AlphaMode,
  color?: [number, number, number],
): void {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, width, height);
  const rows = stripRows(width, height);
  const xm = axisMap(mask.width, width);
  const ym = axisMap(mask.height, height);
  for (let y0 = 0; y0 < height; y0 += rows) {
    const n = Math.min(rows, height - y0);
    const strip = ctx.getImageData(0, y0, width, n);
    applyMaskToStrip(strip.data, width, height, y0, n, mask, mode, color, xm, ym);
    ctx.putImageData(strip, 0, y0);
  }
}

/** True if a canvas of this size can actually be created and drawn on. */
export function canvasWorks(width: number, height: number): boolean {
  try {
    const c =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(width, height)
        : Object.assign(document.createElement('canvas'), { width, height });
    const ctx = c.getContext('2d') as Ctx2D | null;
    if (!ctx) return false;
    ctx.fillStyle = '#fff';
    ctx.fillRect(width - 1, height - 1, 1, 1);
    const ok = ctx.getImageData(width - 1, height - 1, 1, 1).data[3] === 255;
    if ('width' in c) {
      c.width = 1;
      c.height = 1;
    }
    return ok;
  } catch {
    return false;
  }
}

/** Largest same-aspect size that a real canvas accepts (binary search on scale). */
export function probeMaxCanvas(width: number, height: number): { width: number; height: number } {
  if (canvasWorks(width, height)) return { width, height };
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (canvasWorks(Math.max(1, Math.floor(width * mid)), Math.max(1, Math.floor(height * mid)))) lo = mid;
    else hi = mid;
  }
  return { width: Math.max(1, Math.floor(width * lo)), height: Math.max(1, Math.floor(height * lo)) };
}
