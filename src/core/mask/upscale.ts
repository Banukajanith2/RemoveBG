// Bilinear mask resampling with half-pixel centers (same convention as
// OpenCV INTER_LINEAR and ONNX Resize with coordinate_transformation_mode=half_pixel).
// Works on single-channel Uint8 masks and can write straight into an RGBA alpha channel,
// one horizontal strip at a time, so a full-size copy of the mask is never needed.

export interface Mask {
  data: Uint8Array;
  width: number;
  height: number;
}

/** Precomputed source indices and weights for one axis. */
export interface AxisMap {
  i0: Int32Array;
  i1: Int32Array;
  /** Weight of i1 in fixed point 0..256. */
  w1: Uint16Array;
}

export function axisMap(srcLen: number, dstLen: number): AxisMap {
  const i0 = new Int32Array(dstLen);
  const i1 = new Int32Array(dstLen);
  const w1 = new Uint16Array(dstLen);
  const scale = srcLen / dstLen;
  for (let d = 0; d < dstLen; d++) {
    let s = (d + 0.5) * scale - 0.5;
    if (s < 0) s = 0;
    const max = srcLen - 1;
    if (s > max) s = max;
    const a = Math.floor(s);
    const b = a < max ? a + 1 : a;
    i0[d] = a;
    i1[d] = b;
    w1[d] = Math.round((s - a) * 256);
  }
  return { i0, i1, w1 };
}

/**
 * Resamples rows [y0, y1) of the destination and passes each output value to `write`.
 * Uses integer math: result = round(bilinear) in 0..255.
 */
export function resampleRows(
  src: Mask,
  dstW: number,
  dstH: number,
  y0: number,
  y1: number,
  write: (x: number, y: number, v: number) => void,
  xm: AxisMap = axisMap(src.width, dstW),
  ym: AxisMap = axisMap(src.height, dstH),
): void {
  const sw = src.width;
  const d = src.data;
  for (let y = y0; y < y1; y++) {
    const r0 = ym.i0[y]! * sw;
    const r1 = ym.i1[y]! * sw;
    const wy = ym.w1[y]!;
    const wy0 = 256 - wy;
    for (let x = 0; x < dstW; x++) {
      const a = xm.i0[x]!;
      const b = xm.i1[x]!;
      const wx = xm.w1[x]!;
      const wx0 = 256 - wx;
      const top = d[r0 + a]! * wx0 + d[r0 + b]! * wx;
      const bot = d[r1 + a]! * wx0 + d[r1 + b]! * wx;
      // top and bot are scaled by 256, the sum by 65536. Add half for rounding.
      write(x, y, (top * wy0 + bot * wy + 32768) >> 16);
    }
  }
}

/** Full resize into a new mask. Fine for previews and tests, avoid for huge exports. */
export function resizeMask(src: Mask, dstW: number, dstH: number): Mask {
  const out = new Uint8Array(dstW * dstH);
  resampleRows(src, dstW, dstH, 0, dstH, (x, y, v) => {
    out[y * dstW + x] = v;
  });
  return { data: out, width: dstW, height: dstH };
}

export type AlphaMode = 'cutout' | 'mask' | 'solid';

/**
 * Applies the mask to an RGBA strip that covers destination rows [y0, y0 + rows).
 * - cutout: alpha = mask
 * - mask:   RGB = mask, alpha = 255 (grayscale mask image)
 * - solid:  RGB blended over `color` by mask, alpha = 255
 */
export function applyMaskToStrip(
  strip: Uint8ClampedArray,
  dstW: number,
  dstH: number,
  y0: number,
  rows: number,
  src: Mask,
  mode: AlphaMode,
  color: [number, number, number] = [255, 255, 255],
  xm: AxisMap = axisMap(src.width, dstW),
  ym: AxisMap = axisMap(src.height, dstH),
): void {
  const [cr, cg, cb] = color;
  resampleRows(
    src,
    dstW,
    dstH,
    y0,
    y0 + rows,
    (x, y, v) => {
      const p = ((y - y0) * dstW + x) * 4;
      if (mode === 'cutout') {
        strip[p + 3] = v;
      } else if (mode === 'mask') {
        strip[p] = v;
        strip[p + 1] = v;
        strip[p + 2] = v;
        strip[p + 3] = 255;
      } else {
        const inv = 255 - v;
        strip[p] = (strip[p]! * v + cr * inv + 127) / 255;
        strip[p + 1] = (strip[p + 1]! * v + cg * inv + 127) / 255;
        strip[p + 2] = (strip[p + 2]! * v + cb * inv + 127) / 255;
        strip[p + 3] = 255;
      }
    },
    xm,
    ym,
  );
}
