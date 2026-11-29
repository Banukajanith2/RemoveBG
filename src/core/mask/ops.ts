// Mask cleanup and combination. Masks are Uint8 0..255, row-major, single channel.

import { resizeMask, type Mask } from './upscale';

/** Labels connected components of pixels where `fg(v)` is true (4-connectivity). */
function components(
  data: Uint8Array,
  w: number,
  h: number,
  fg: (v: number) => boolean,
): { labels: Int32Array; sizes: number[]; touchesBorder: boolean[] } {
  const labels = new Int32Array(w * h).fill(-1);
  const sizes: number[] = [];
  const touchesBorder: boolean[] = [];
  const stack = new Int32Array(w * h);
  for (let start = 0; start < w * h; start++) {
    if (labels[start] !== -1 || !fg(data[start]!)) continue;
    const id = sizes.length;
    let size = 0;
    let border = false;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = id;
    while (sp) {
      const i = stack[--sp]!;
      size++;
      const x = i % w;
      const y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
      if (x > 0 && labels[i - 1] === -1 && fg(data[i - 1]!)) (labels[i - 1] = id), (stack[sp++] = i - 1);
      if (x < w - 1 && labels[i + 1] === -1 && fg(data[i + 1]!)) (labels[i + 1] = id), (stack[sp++] = i + 1);
      if (y > 0 && labels[i - w] === -1 && fg(data[i - w]!)) (labels[i - w] = id), (stack[sp++] = i - w);
      if (y < h - 1 && labels[i + w] === -1 && fg(data[i + w]!)) (labels[i + w] = id), (stack[sp++] = i + w);
    }
    sizes.push(size);
    touchesBorder.push(border);
  }
  return { labels, sizes, touchesBorder };
}

const isOn = (v: number) => v >= 128;
const isOff = (v: number) => v < 128;

/** Removes foreground islands smaller than `minArea` pixels. */
export function removeIslands(m: Mask, minArea: number): Mask {
  if (minArea <= 0) return m;
  const { labels, sizes } = components(m.data, m.width, m.height, isOn);
  const out = new Uint8Array(m.data);
  for (let i = 0; i < out.length; i++) if (labels[i]! >= 0 && sizes[labels[i]!]! < minArea) out[i] = 0;
  return { ...m, data: out };
}

/** Fills holes (background regions not touching the border) up to `maxArea` pixels. */
export function fillHoles(m: Mask, maxArea: number): Mask {
  if (maxArea <= 0) return m;
  const { labels, sizes, touchesBorder } = components(m.data, m.width, m.height, isOff);
  const out = new Uint8Array(m.data);
  for (let i = 0; i < out.length; i++) {
    const l = labels[i]!;
    if (l >= 0 && !touchesBorder[l] && sizes[l]! <= maxArea) out[i] = 255;
  }
  return { ...m, data: out };
}

function boxBlurH(src: Uint8Array, dst: Uint8Array, w: number, h: number, r: number) {
  const d = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += src[row + Math.min(w - 1, Math.max(0, k))]!;
    for (let x = 0; x < w; x++) {
      dst[row + x] = Math.round(acc / d);
      acc += src[row + Math.min(w - 1, x + r + 1)]! - src[row + Math.max(0, x - r)]!;
    }
  }
}

function boxBlurV(src: Uint8Array, dst: Uint8Array, w: number, h: number, r: number) {
  const d = 2 * r + 1;
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += src[Math.min(h - 1, Math.max(0, k)) * w + x]!;
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = Math.round(acc / d);
      acc += src[Math.min(h - 1, y + r + 1) * w + x]! - src[Math.max(0, y - r) * w + x]!;
    }
  }
}

/** Softens edges: two passes of a separable box blur (close to a Gaussian). */
export function feather(m: Mask, radius: number): Mask {
  const r = Math.round(radius);
  if (r <= 0) return m;
  const { width: w, height: h } = m;
  const a = new Uint8Array(m.data);
  const b = new Uint8Array(a.length);
  for (let pass = 0; pass < 2; pass++) {
    boxBlurH(a, b, w, h, r);
    boxBlurV(b, a, w, h, r);
  }
  return { ...m, data: a };
}

export interface Fragmentation {
  islands: number;
  /** Share of the foreground in the largest island, 0..1. */
  largestShare: number;
  /** Share of the image covered, 0..1. */
  coverage: number;
}

export function fragmentation(m: Mask): Fragmentation {
  const { sizes } = components(m.data, m.width, m.height, isOn);
  const total = sizes.reduce((a, b) => a + b, 0);
  return {
    islands: sizes.length,
    largestShare: total ? Math.max(...sizes) / total : 0,
    coverage: total / (m.width * m.height),
  };
}

/** Heuristic for the "this looks fragmented" hint. */
export function looksFragmented(f: Fragmentation): boolean {
  return f.coverage > 0 && (f.islands > 6 || f.largestShare < 0.75);
}

export function emptyMask(w: number, h: number, value = 0): Mask {
  return { data: new Uint8Array(w * h).fill(value), width: w, height: h };
}

/** Resizes when needed so all masks share one grid. */
export function toSize(m: Mask, w: number, h: number): Mask {
  return m.width === w && m.height === h ? m : resizeMask(m, w, h);
}

export function union(masks: Mask[], w: number, h: number): Mask {
  const out = new Uint8Array(w * h);
  for (const m of masks) {
    const d = toSize(m, w, h).data;
    for (let i = 0; i < out.length; i++) if (d[i]! > out[i]!) out[i] = d[i]!;
  }
  return { data: out, width: w, height: h };
}

/** alpha * (1 - sel): removes the selection from the current alpha. */
export function subtract(alpha: Mask, sel: Mask): Mask {
  const s = toSize(sel, alpha.width, alpha.height).data;
  const out = new Uint8Array(alpha.data.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.round((alpha.data[i]! * (255 - s[i]!)) / 255);
  return { ...alpha, data: out };
}

/** alpha * sel: keeps only the selection. */
export function intersect(alpha: Mask, sel: Mask): Mask {
  const s = toSize(sel, alpha.width, alpha.height).data;
  const out = new Uint8Array(alpha.data.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.round((alpha.data[i]! * s[i]!) / 255);
  return { ...alpha, data: out };
}

export function isEmpty(m: Mask): boolean {
  for (let i = 0; i < m.data.length; i++) if (m.data[i]! >= 128) return false;
  return true;
}
