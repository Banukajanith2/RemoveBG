// "Refine edges": a guided filter (He, Sun and Tang) that snaps a soft, low-resolution mask
// to the edges of the photo itself. It runs at a capped working size (long side up to 2048),
// which keeps it cheap, and the result is then upscaled to the original like any mask.

/** Mean over a (2r+1)^2 window, with windows clipped at the borders. Separable, O(n). */
export function boxMean(src: Float32Array, w: number, h: number, r: number, out: Float32Array = new Float32Array(src.length)): Float32Array {
  const tmp = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    let lo = 0;
    let hi = -1;
    for (let x = 0; x < w; x++) {
      const nhi = Math.min(w - 1, x + r);
      const nlo = Math.max(0, x - r);
      while (hi < nhi) acc += src[row + ++hi]!;
      while (lo < nlo) acc -= src[row + lo++]!;
      tmp[row + x] = acc / (hi - lo + 1);
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    let lo = 0;
    let hi = -1;
    for (let y = 0; y < h; y++) {
      const nhi = Math.min(h - 1, y + r);
      const nlo = Math.max(0, y - r);
      while (hi < nhi) acc += tmp[++hi * w + x]!;
      while (lo < nlo) acc -= tmp[lo++ * w + x]!;
      out[y * w + x] = acc / (hi - lo + 1);
    }
  }
  return out;
}

/** q = mean(a) * I + mean(b), with a, b fitted locally so q follows the guide's edges. */
export function guidedFilter(guide: Float32Array, p: Float32Array, w: number, h: number, r: number, eps: number): Float32Array {
  const n = w * h;
  const meanI = boxMean(guide, w, h, r);
  const meanP = boxMean(p, w, h, r);
  const tmp = new Float32Array(n);
  for (let i = 0; i < n; i++) tmp[i] = guide[i]! * guide[i]!;
  const corrI = boxMean(tmp, w, h, r);
  for (let i = 0; i < n; i++) tmp[i] = guide[i]! * p[i]!;
  const corrIP = boxMean(tmp, w, h, r);
  const a = tmp; // reuse
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const varI = corrI[i]! - meanI[i]! * meanI[i]!;
    const cov = corrIP[i]! - meanI[i]! * meanP[i]!;
    a[i] = cov / (varI + eps);
    b[i] = meanP[i]! - a[i]! * meanI[i]!;
  }
  const meanA = boxMean(a, w, h, r, meanI);
  const meanB = boxMean(b, w, h, r, meanP);
  const q = corrI; // reuse
  for (let i = 0; i < n; i++) q[i] = meanA[i]! * guide[i]! + meanB[i]!;
  return q;
}

/** RGBA pixels to luma 0..1 (Rec. 601 weights). */
export function luma(rgba: Uint8ClampedArray | Uint8Array): Float32Array {
  const n = rgba.length / 4;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!) / 255;
  return out;
}

export interface RefineOptions {
  /** Window radius in pixels at the working size. */
  radius: number;
  /** Regularization: smaller follows the photo's edges more closely. */
  eps: number;
  /** Contrast around 0.5 after filtering, to avoid soft halos (1 = none). */
  contrast: number;
  /** Half width of the edge band that may change, in pixels. */
  band: number;
}

/**
 * Tuned on a real photo (helmet and wheel edges): a small window, low eps and a mild
 * contrast give cleaner edges without halos. Larger windows or eps made light halos.
 */
export function refineOptions(w: number, h: number): RefineOptions {
  const radius = Math.max(2, Math.round(Math.max(w, h) / 480));
  return { radius, eps: 1e-4, contrast: 1.5, band: Math.max(2, Math.round(radius * 0.75)) };
}

/**
 * Refines a mask (0..255, already at the guide's size). Pixels that are clearly inside or
 * outside stay as they are; only the transition band is replaced by the filtered value, so
 * solid areas never get holes or haze.
 */
export function refineMask(mask: Uint8Array, guideRgba: Uint8ClampedArray | Uint8Array, w: number, h: number, opt = refineOptions(w, h)): Uint8Array {
  const p = new Float32Array(w * h);
  for (let i = 0; i < p.length; i++) p[i] = mask[i]! / 255;
  const q = guidedFilter(luma(guideRgba), p, w, h, opt.radius, opt.eps);
  // Transition band: where the box-smoothed mask is neither ~0 nor ~1.
  const band = boxMean(p, w, h, opt.band);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) {
    const s = band[i]!;
    if (s <= 0.002 || s >= 0.998) out[i] = mask[i]!;
    else out[i] = Math.max(0, Math.min(255, Math.round(((q[i]! - 0.5) * opt.contrast + 0.5) * 255)));
  }
  return out;
}
