import { describe, expect, it } from 'vitest';
import { DEFAULT_MAX_SIDE, IOS_MAX_AREA, fitsLimits, maxSupportedSize, stripRows } from './size';
import { readPngInfo } from './png';

const IOS = { maxArea: IOS_MAX_AREA, maxSide: DEFAULT_MAX_SIDE };

describe('canvas limits', () => {
  it('1920x1080 fits iOS limits and is returned unchanged', () => {
    expect(fitsLimits(1920, 1080, IOS)).toBe(true);
    expect(maxSupportedSize(1920, 1080, IOS)).toEqual({ width: 1920, height: 1080 });
  });

  it('a 48 MP photo does not fit iOS, and the suggestion fits and keeps the aspect ratio', () => {
    const w = 8064;
    const h = 6048;
    expect(fitsLimits(w, h, IOS)).toBe(false);
    const s = maxSupportedSize(w, h, IOS);
    expect(fitsLimits(s.width, s.height, IOS)).toBe(true);
    expect(s.width * s.height).toBeGreaterThan(IOS_MAX_AREA * 0.99);
    expect(s.width / s.height).toBeCloseTo(w / h, 2);
  });

  it('respects the max side for very wide images', () => {
    const s = maxSupportedSize(40000, 1000, { maxArea: 1e9, maxSide: 16384 });
    expect(s.width).toBeLessThanOrEqual(16384);
    expect(s.width / s.height).toBeCloseTo(40, 0);
  });

  it('strip rows stay within the memory budget', () => {
    expect(stripRows(8000, 6000, 32 * 1024 * 1024)).toBe(1048);
    expect(stripRows(10, 10)).toBe(10);
  });
});

describe('PNG header', () => {
  it('reads width, height and color type from IHDR', () => {
    const b = new Uint8Array(33);
    b.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    const dv = new DataView(b.buffer);
    dv.setUint32(16, 1920);
    dv.setUint32(20, 1080);
    b[24] = 8;
    b[25] = 6;
    expect(readPngInfo(b)).toEqual({ width: 1920, height: 1080, bitDepth: 8, colorType: 6 });
  });

  it('rejects non-PNG data', () => {
    expect(() => readPngInfo(new Uint8Array(40))).toThrow();
  });
});
