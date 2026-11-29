// Synthetic self-test image used to check that a backend produces sane output.
// Must match selftest_image() in scripts/build_isnet.py exactly.

export const SELFTEST_SIZE = 1024;

/** RGBA pixels, 1024x1024: background gradient, orange disc in the middle. */
export function selfTestImage(size = SELFTEST_SIZE): Uint8ClampedArray {
  const px = new Uint8ClampedArray(size * size * 4);
  const c = size / 2;
  const r2 = (300 * size) / 1024;
  const rr = r2 * r2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const inDisc = (x - c) * (x - c) + (y - c) * (y - c) < rr;
      if (inDisc) {
        px[i] = 230;
        px[i + 1] = 120;
        px[i + 2] = 60;
      } else {
        px[i] = Math.floor(x / 4);
        px[i + 1] = Math.floor(y / 4);
        px[i + 2] = 200;
      }
      px[i + 3] = 255;
    }
  }
  return px;
}

/** Mean-pools a square mask (values 0..1) into a 16x16 thumbnail, rounded to 3 decimals. */
export function thumb16(mask: Float32Array | Uint8Array, size: number, scale = 1): number[] {
  const block = size / 16;
  const out: number[] = [];
  for (let by = 0; by < 16; by++) {
    for (let bx = 0; bx < 16; bx++) {
      let s = 0;
      for (let y = by * block; y < (by + 1) * block; y++) {
        const row = y * size;
        for (let x = bx * block; x < (bx + 1) * block; x++) s += mask[row + x]!;
      }
      out.push(Math.round((s / (block * block) / scale) * 1000) / 1000);
    }
  }
  return out;
}

export interface SelfTestResult {
  ok: boolean;
  reason?: string;
  meanAbsDiff?: number;
}

/**
 * Checks raw model output (before post-processing) and its post-processed thumbnail.
 * Fails on NaN or Infinity, a constant output, or a thumbnail far from the fp32 reference.
 */
export function judgeSelfTest(
  raw: Float32Array,
  thumb: number[],
  reference: number[] | undefined,
  maxMeanAbsDiff: number,
): SelfTestResult {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i]!;
    if (!Number.isFinite(v)) return { ok: false, reason: 'output contains NaN or Infinity' };
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (max - min < 1e-4) return { ok: false, reason: 'output is constant' };
  if (!reference || reference.length !== thumb.length) return { ok: true };
  let d = 0;
  for (let i = 0; i < thumb.length; i++) d += Math.abs(thumb[i]! - reference[i]!);
  const meanAbsDiff = d / thumb.length;
  if (meanAbsDiff > maxMeanAbsDiff) {
    return { ok: false, reason: `output differs from reference (${meanAbsDiff.toFixed(3)})`, meanAbsDiff };
  }
  return { ok: true, meanAbsDiff };
}
