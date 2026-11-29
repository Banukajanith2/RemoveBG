import type { Preprocess } from '../../models/manifest';

/**
 * Converts RGBA pixels (row-major, w*h*4) into a float32 NCHW tensor buffer (1x3xhxw),
 * applying the model's normalization: ((v / scale) - mean) / std.
 * With scale 'max' the divisor is the max RGB value of the whole image (rembg style).
 */
export function rgbaToNCHW(
  rgba: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number,
  spec: Preprocess,
  out: Float32Array = new Float32Array(3 * w * h),
): Float32Array {
  const n = w * h;
  if (rgba.length < n * 4) throw new Error(`rgbaToNCHW: expected ${n * 4} bytes, got ${rgba.length}`);
  if (out.length < 3 * n) throw new Error('rgbaToNCHW: output buffer too small');

  let divisor: number;
  if (spec.scale === 'max') {
    let m = 0;
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const r = rgba[p]!;
      const g = rgba[p + 1]!;
      const b = rgba[p + 2]!;
      if (r > m) m = r;
      if (g > m) m = g;
      if (b > m) m = b;
    }
    divisor = Math.max(m, 1e-6);
  } else {
    divisor = spec.scale;
  }

  const [mr, mg, mb] = spec.mean;
  const [sr, sg, sb] = spec.std;
  // Fold (v / d - mean) / std into v * k + c per channel.
  const kr = 1 / (divisor * sr);
  const kg = 1 / (divisor * sg);
  const kb = 1 / (divisor * sb);
  const cr = -mr / sr;
  const cg = -mg / sg;
  const cb = -mb / sb;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    out[i] = rgba[p]! * kr + cr;
    out[n + i] = rgba[p + 1]! * kg + cg;
    out[2 * n + i] = rgba[p + 2]! * kb + cb;
  }
  return out;
}
