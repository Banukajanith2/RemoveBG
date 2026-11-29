import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { PngWriter, crc32, type PngColor } from './pngWriter';
import { readPngInfo } from './png';

/** Minimal PNG decoder for tests: checks every CRC, inflates IDAT, undoes the filters. */
function decode(bytes: Uint8Array) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 8;
  const idat: Uint8Array[] = [];
  const types: string[] = [];
  while (p < bytes.length) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    const crc = dv.getUint32(p + 8 + len);
    expect((crc32(bytes.subarray(p + 4, p + 8 + len)) ^ 0xffffffff) >>> 0, `${type} CRC`).toBe(crc);
    types.push(type);
    if (type === 'IDAT') idat.push(bytes.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const info = readPngInfo(bytes);
  const bpp = info.colorType === 6 ? 4 : info.colorType === 2 ? 3 : 1;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = info.width * bpp;
  const px = new Uint8Array(info.height * stride);
  for (let y = 0; y < info.height; y++) {
    const f = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i]!;
      const a = i >= bpp ? px[y * stride + i - bpp]! : 0;
      const b = y > 0 ? px[(y - 1) * stride + i]! : 0;
      const c = i >= bpp && y > 0 ? px[(y - 1) * stride + i - bpp]! : 0;
      let pred = 0;
      if (f === 1) pred = a;
      else if (f === 2) pred = b;
      else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) {
        const q = a + b - c;
        const pa = Math.abs(q - a);
        const pb = Math.abs(q - b);
        const pc = Math.abs(q - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[y * stride + i] = (x + pred) & 0xff;
    }
  }
  return { info, px, types };
}

function rgbaImage(w: number, h: number): Uint8Array {
  const d = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) d.set([(i * 37) & 255, (i * 91) & 255, (i * 13 + 7) & 255, (i * 53) & 255], i * 4);
  return d;
}

async function encode(rgba: Uint8Array, w: number, h: number, color: PngColor, strip: number) {
  const wr = new PngWriter(w, h, color);
  for (let y = 0; y < h; y += strip) {
    const n = Math.min(strip, h - y);
    await wr.writeRows(rgba.subarray(y * w * 4, (y + n) * w * 4), n);
  }
  return new Uint8Array(await (await wr.finish()).arrayBuffer());
}

describe('PngWriter', () => {
  it('RGBA round trip is exact, including fully transparent pixels with color', async () => {
    const w = 7;
    const h = 5;
    const img = rgbaImage(w, h);
    const { info, px, types } = decode(await encode(img, w, h, 'rgba', 2));
    expect(info).toEqual({ width: 7, height: 5, bitDepth: 8, colorType: 6 });
    expect(types[0]).toBe('IHDR');
    expect(types.at(-1)).toBe('IEND');
    expect(Array.from(px)).toEqual(Array.from(img));
  });

  it('RGB drops alpha, gray keeps the first channel', async () => {
    const w = 4;
    const h = 3;
    const img = rgbaImage(w, h);
    const rgb = decode(await encode(img, w, h, 'rgb', 3));
    expect(rgb.info.colorType).toBe(2);
    expect(Array.from(rgb.px.subarray(0, 3))).toEqual(Array.from(img.subarray(0, 3)));
    const gray = decode(await encode(img, w, h, 'gray', 1));
    expect(gray.info.colorType).toBe(0);
    expect(Array.from(gray.px)).toEqual(Array.from({ length: w * h }, (_, i) => img[i * 4]!));
  });

  it('strip size does not change the output pixels', async () => {
    const w = 33;
    const h = 17;
    const img = rgbaImage(w, h);
    const a = decode(await encode(img, w, h, 'rgba', 1)).px;
    const b = decode(await encode(img, w, h, 'rgba', 17)).px;
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('refuses to finish early or to take too many rows', async () => {
    const wr = new PngWriter(2, 2);
    await wr.writeRows(new Uint8Array(8), 1);
    await expect(wr.finish()).rejects.toThrow();
    const wr2 = new PngWriter(2, 1);
    await expect(wr2.writeRows(new Uint8Array(16), 2)).rejects.toThrow();
  });
});
