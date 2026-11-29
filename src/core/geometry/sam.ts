// Coordinate handling for SAM. The image is resized so its long side is 1024 (same rounding
// as SAM's ResizeLongestSide), then padded at the bottom and right to 1024x1024 inside the
// encoder graph. Prompts are given in that 1024 space. The decoder's low-res masks are
// 256x256 logits covering the padded 1024x1024 square (4 input pixels per mask pixel).
//
// "Work resolution" in this app is the resized, unpadded size (w x h). Region masks are
// stored at that size, and export scales them to the original image size.

import type { Pt } from './view';

export const SAM_SIZE = 1024;
export const SAM_LOWRES = 256;
const LOWRES_STEP = SAM_SIZE / SAM_LOWRES; // 4

export interface SamFrame {
  srcW: number;
  srcH: number;
  /** Resized (unpadded) size, long side 1024. */
  w: number;
  h: number;
}

export function samFrame(srcW: number, srcH: number): SamFrame {
  const s = SAM_SIZE / Math.max(srcW, srcH);
  return { srcW, srcH, w: Math.floor(srcW * s + 0.5), h: Math.floor(srcH * s + 0.5) };
}

/** Original image pixel coordinates to SAM 1024 space (per-axis scale, padding does not shift). */
export function imageToSam(p: Pt, f: SamFrame): Pt {
  return { x: (p.x * f.w) / f.srcW, y: (p.y * f.h) / f.srcH };
}

export function samToImage(p: Pt, f: SamFrame): Pt {
  return { x: (p.x * f.srcW) / f.w, y: (p.y * f.srcH) / f.h };
}

/**
 * Maps one 256x256 low-res logit mask back to an output grid that covers the whole
 * original image (any size, usually the work resolution or the original size).
 * Crops the padding, samples bilinearly with half-pixel centers, and thresholds at 0
 * (SAM's mask threshold). Returns 0 or 255 per pixel.
 */
export function lowResToMask(
  logits: Float32Array,
  f: SamFrame,
  outW: number,
  outH: number,
  offset = 0,
  threshold = 0,
): Uint8Array {
  const out = new Uint8Array(outW * outH);
  const n = SAM_LOWRES;
  const map = (len: number, samLen: number) => {
    const i0 = new Int32Array(len);
    const i1 = new Int32Array(len);
    const w = new Float32Array(len);
    for (let d = 0; d < len; d++) {
      // output pixel center -> SAM 1024 space -> low-res space (pixel centers at 4i + 2)
      let u = ((d + 0.5) * samLen) / len / LOWRES_STEP - 0.5;
      if (u < 0) u = 0;
      if (u > n - 1) u = n - 1;
      const a = Math.floor(u);
      i0[d] = a;
      i1[d] = Math.min(a + 1, n - 1);
      w[d] = u - a;
    }
    return { i0, i1, w };
  };
  const xm = map(outW, f.w);
  const ym = map(outH, f.h);
  for (let y = 0; y < outH; y++) {
    const r0 = offset + ym.i0[y]! * n;
    const r1 = offset + ym.i1[y]! * n;
    const wy = ym.w[y]!;
    for (let x = 0; x < outW; x++) {
      const a = xm.i0[x]!;
      const b = xm.i1[x]!;
      const wx = xm.w[x]!;
      const top = logits[r0 + a]! * (1 - wx) + logits[r0 + b]! * wx;
      const bot = logits[r1 + a]! * (1 - wx) + logits[r1 + b]! * wx;
      out[y * outW + x] = top * (1 - wy) + bot * wy > threshold ? 255 : 0;
    }
  }
  return out;
}
