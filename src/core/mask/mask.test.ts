import { describe, expect, it } from 'vitest';
import { minMaxNormalize, sigmoid, unitToUint8 } from './post';
import { applyMaskToStrip, axisMap, resizeMask, type Mask } from './upscale';

describe('post-processing', () => {
  it('min-max maps the range to 0..1', () => {
    expect(Array.from(minMaxNormalize(new Float32Array([2, 4, 6])))).toEqual([0, 0.5, 1]);
  });
  it('min-max of a constant output is all zeros, not NaN', () => {
    expect(Array.from(minMaxNormalize(new Float32Array([3, 3])))).toEqual([0, 0]);
  });
  it('sigmoid', () => {
    const s = sigmoid(new Float32Array([0, 100, -100]));
    expect(s[0]).toBeCloseTo(0.5, 6);
    expect(s[1]).toBeCloseTo(1, 6);
    expect(s[2]).toBeCloseTo(0, 6);
  });
  it('unit to uint8 rounds and clamps', () => {
    expect(Array.from(unitToUint8(new Float32Array([-1, 0, 0.5, 1, 2])))).toEqual([0, 0, 128, 255, 255]);
  });
});

describe('bilinear mask upscale', () => {
  it('axis map uses half-pixel centers', () => {
    // 2 -> 4: dst centers map to src -0.25 (clamped 0), 0.25, 0.75, 1.25 (clamped 1)
    const m = axisMap(2, 4);
    expect(Array.from(m.i0)).toEqual([0, 0, 0, 1]);
    expect(Array.from(m.w1)).toEqual([0, 64, 192, 0]);
  });

  it('identity size returns the same mask', () => {
    const src: Mask = { data: new Uint8Array([0, 50, 100, 150, 200, 250]), width: 3, height: 2 };
    expect(Array.from(resizeMask(src, 3, 2).data)).toEqual(Array.from(src.data));
  });

  it('a constant mask stays constant at any size', () => {
    const src: Mask = { data: new Uint8Array(16).fill(77), width: 4, height: 4 };
    const out = resizeMask(src, 1920, 1080);
    expect(out.width).toBe(1920);
    expect(out.height).toBe(1080);
    expect(out.data.every((v) => v === 77)).toBe(true);
  });

  it('interpolates between two pixels', () => {
    const src: Mask = { data: new Uint8Array([0, 255]), width: 2, height: 1 };
    // 2 -> 4 wide: 0, 0.25*255, 0.75*255, 255
    expect(Array.from(resizeMask(src, 4, 1).data)).toEqual([0, 64, 191, 255]);
  });

  it('1024x1024 mask upscales to non-square original size (1920x1080)', () => {
    const data = new Uint8Array(1024 * 1024);
    // left half opaque
    for (let y = 0; y < 1024; y++) data.fill(255, y * 1024, y * 1024 + 512);
    const out = resizeMask({ data, width: 1024, height: 1024 }, 1920, 1080);
    expect(out.data.length).toBe(1920 * 1080);
    const row = 540 * 1920;
    expect(out.data[row + 100]).toBe(255);
    expect(out.data[row + 1800]).toBe(0);
    // the edge lands at x = 960 (half of 1920)
    expect(out.data[row + 958]).toBe(255);
    expect(out.data[row + 961]).toBe(0);
  });

  it('downscale also works (mask larger than the image)', () => {
    const src: Mask = { data: new Uint8Array(64).fill(200), width: 8, height: 8 };
    expect(Array.from(resizeMask(src, 2, 2).data)).toEqual([200, 200, 200, 200]);
  });
});

describe('applyMaskToStrip', () => {
  const src: Mask = { data: new Uint8Array([0, 255, 128, 64]), width: 2, height: 2 };
  const pixels = () => new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255]);

  it('cutout writes alpha only, RGB untouched', () => {
    const s = pixels();
    applyMaskToStrip(s, 2, 2, 0, 2, src, 'cutout');
    expect(Array.from(s)).toEqual([10, 20, 30, 0, 40, 50, 60, 255, 70, 80, 90, 128, 100, 110, 120, 64]);
  });

  it('mask mode writes grayscale, opaque', () => {
    const s = pixels();
    applyMaskToStrip(s, 2, 2, 0, 2, src, 'mask');
    expect(Array.from(s.slice(0, 8))).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
  });

  it('solid mode blends over the color', () => {
    const s = pixels();
    applyMaskToStrip(s, 2, 2, 0, 2, src, 'solid', [255, 0, 0]);
    expect(Array.from(s.slice(0, 4))).toEqual([255, 0, 0, 255]); // fully background
    expect(Array.from(s.slice(4, 8))).toEqual([40, 50, 60, 255]); // fully foreground
  });

  it('strips cover rows independently and match a full pass', () => {
    const big: Mask = { data: new Uint8Array(Array.from({ length: 64 }, (_, i) => i * 4)), width: 8, height: 8 };
    const W = 13;
    const H = 11;
    const full = new Uint8ClampedArray(W * H * 4).fill(255);
    applyMaskToStrip(full, W, H, 0, H, big, 'cutout');
    for (let y0 = 0; y0 < H; y0 += 4) {
      const rows = Math.min(4, H - y0);
      const strip = new Uint8ClampedArray(W * rows * 4).fill(255);
      applyMaskToStrip(strip, W, H, y0, rows, big, 'cutout');
      expect(Array.from(strip)).toEqual(Array.from(full.slice(y0 * W * 4, (y0 + rows) * W * 4)));
    }
  });
});
