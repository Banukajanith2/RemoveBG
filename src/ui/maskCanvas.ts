// Turns masks into small canvases for display. These are drawn scaled onto the editor
// canvas, so they are built once per mask, at mask resolution.

import type { Mask } from '../core/mask/upscale';

function canvasOf(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

export function hexToRgbTuple(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Color tint where the mask is on, with the given opacity (0..1). */
export function tintCanvas(m: Mask, color: string, opacity: number): HTMLCanvasElement {
  const [c, ctx] = canvasOf(m.width, m.height);
  const img = ctx.createImageData(m.width, m.height);
  const [r, g, b] = hexToRgbTuple(color);
  for (let i = 0; i < m.data.length; i++) {
    const a = m.data[i]!;
    if (!a) continue;
    const p = i * 4;
    img.data[p] = r;
    img.data[p + 1] = g;
    img.data[p + 2] = b;
    img.data[p + 3] = Math.round(a * opacity);
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Dark veil over the parts that are already removed (alpha < 255). */
export function removedVeil(alpha: Mask, color = '#0b0d12', opacity = 0.78): HTMLCanvasElement {
  const [c, ctx] = canvasOf(alpha.width, alpha.height);
  const img = ctx.createImageData(alpha.width, alpha.height);
  const [r, g, b] = hexToRgbTuple(color);
  for (let i = 0; i < alpha.data.length; i++) {
    const p = i * 4;
    img.data[p] = r;
    img.data[p + 1] = g;
    img.data[p + 2] = b;
    img.data[p + 3] = Math.round((255 - alpha.data[i]!) * opacity);
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Indices of mask pixels on the outline (on, with an off 4-neighbor or the image edge). */
export function outline(m: Mask): Int32Array {
  const { width: w, height: h, data } = m;
  const out: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (data[i]! < 128) continue;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || data[i - 1]! < 128 || data[i + 1]! < 128 || data[i - w]! < 128 || data[i + w]! < 128) {
        out.push(i);
      }
    }
  }
  return Int32Array.from(out);
}

/**
 * Marching ants: an outline canvas whose dashes shift with `phase`. Call `paint(phase)`
 * to update it, then draw the canvas scaled (with smoothing off).
 */
export function antsCanvas(m: Mask): { canvas: HTMLCanvasElement; paint: (phase: number) => void } {
  const [c, ctx] = canvasOf(m.width, m.height);
  const img = ctx.createImageData(m.width, m.height);
  const edge = outline(m);
  const w = m.width;
  const paint = (phase: number) => {
    for (let k = 0; k < edge.length; k++) {
      const i = edge[k]!;
      const x = i % w;
      const y = (i - x) / w;
      const on = (((x + y + phase) >> 2) & 1) === 0;
      const p = i * 4;
      const v = on ? 255 : 20;
      img.data[p] = v;
      img.data[p + 1] = v;
      img.data[p + 2] = v;
      img.data[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  };
  paint(0);
  return { canvas: c, paint };
}
