// Canvas size limits. Browsers cap canvas area (iOS Safari about 16.7 megapixels) and side
// length. We never downscale silently: if the image does not fit, the caller shows a clear
// message and offers the largest size that fits, keeping the aspect ratio.

export const IOS_MAX_AREA = 16_777_216;
export const DEFAULT_MAX_SIDE = 16_384;

export interface CanvasLimits {
  maxArea: number;
  maxSide: number;
}

export function fitsLimits(w: number, h: number, lim: CanvasLimits): boolean {
  return w > 0 && h > 0 && w <= lim.maxSide && h <= lim.maxSide && w * h <= lim.maxArea;
}

/** Largest integer size with the same aspect ratio that fits the limits. */
export function maxSupportedSize(w: number, h: number, lim: CanvasLimits): { width: number; height: number } {
  if (fitsLimits(w, h, lim)) return { width: w, height: h };
  let s = Math.min(1, lim.maxSide / w, lim.maxSide / h, Math.sqrt(lim.maxArea / (w * h)));
  let nw = Math.max(1, Math.floor(w * s));
  let nh = Math.max(1, Math.floor(h * s));
  while (!fitsLimits(nw, nh, lim) && s > 0) {
    s *= 0.999;
    nw = Math.max(1, Math.floor(w * s));
    nh = Math.max(1, Math.floor(h * s));
  }
  return { width: nw, height: nh };
}

/** Rows per strip so one RGBA strip stays under `budgetBytes`. */
export function stripRows(width: number, height: number, budgetBytes = 32 * 1024 * 1024): number {
  return Math.max(1, Math.min(height, Math.floor(budgetBytes / (width * 4))));
}
