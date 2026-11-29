// Full-size PNG export without a full-size canvas: the original image is read strip by strip
// (and in column tiles when it is wider than a canvas may be), the upscaled mask is applied
// to each strip, and the rows are streamed into the PNG encoder. Memory stays around one
// strip, so huge photos export at their exact size instead of being downscaled.

import { applyMaskToStrip, axisMap, type AlphaMode, type Mask } from '../mask/upscale';
import { stripRows } from './size';
import { PngWriter, type PngColor } from './pngWriter';

const COLOR: Record<AlphaMode, PngColor> = { cutout: 'rgba', solid: 'rgb', mask: 'gray' };

export interface StripExportOptions {
  /** Widest canvas we create (column tiles beyond this). */
  maxTile?: number;
  /** Memory budget for one strip, in bytes. */
  stripBytes?: number;
}

export async function exportPngStrips(
  image: ImageBitmap,
  mask: Mask,
  mode: AlphaMode,
  color: [number, number, number] = [255, 255, 255],
  opts: StripExportOptions = {},
): Promise<Blob> {
  const W = image.width;
  const H = image.height;
  const rows = stripRows(W, H, opts.stripBytes ?? 16 * 1024 * 1024);
  const tileW = Math.min(W, opts.maxTile ?? 4096);
  const canvas = new OffscreenCanvas(tileW, rows);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not create a canvas for export');
  const strip = new Uint8ClampedArray(W * rows * 4);
  const writer = new PngWriter(W, H, COLOR[mode]);
  const xm = axisMap(mask.width, W);
  const ym = axisMap(mask.height, H);
  for (let y0 = 0; y0 < H; y0 += rows) {
    const n = Math.min(rows, H - y0);
    const view = strip.subarray(0, W * n * 4);
    if (mode !== 'mask') {
      for (let x0 = 0; x0 < W; x0 += tileW) {
        const tw = Math.min(tileW, W - x0);
        ctx.clearRect(0, 0, tw, n);
        ctx.drawImage(image, x0, y0, tw, n, 0, 0, tw, n);
        const d = ctx.getImageData(0, 0, tw, n).data;
        if (tw === W) view.set(d);
        else for (let r = 0; r < n; r++) view.set(d.subarray(r * tw * 4, (r + 1) * tw * 4), (r * W + x0) * 4);
      }
    }
    applyMaskToStrip(view, W, H, y0, n, mask, mode, color, xm, ym);
    await writer.writeRows(view, n);
  }
  canvas.width = 1;
  canvas.height = 1;
  return writer.finish();
}
