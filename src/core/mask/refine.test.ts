import { describe, expect, it } from 'vitest';
import { boxMean, guidedFilter, refineMask, refineOptions } from './refine';

describe('box mean', () => {
  it('averages over clipped windows', () => {
    const out = boxMean(Float32Array.from([0, 3, 6, 9]), 4, 1, 1);
    expect(Array.from(out)).toEqual([1.5, 3, 6, 7.5]);
  });
  it('keeps a constant image constant', () => {
    const out = boxMean(new Float32Array(30).fill(0.25), 6, 5, 2);
    expect(out.every((v) => Math.abs(v - 0.25) < 1e-6)).toBe(true);
  });
});

describe('guided filter', () => {
  it('with a flat guide it only smooths (no edge to follow)', () => {
    const w = 20;
    const p = Float32Array.from({ length: w }, (_, x) => (x < 10 ? 1 : 0));
    const q = guidedFilter(new Float32Array(w).fill(0.5), p, w, 1, 2, 1e-3);
    expect(q[9]!).toBeLessThan(1);
    expect(q[10]!).toBeGreaterThan(0);
  });

  it('snaps a blurry mask edge to a sharp edge in the photo', () => {
    const w = 60;
    const edge = 30;
    const guide = Float32Array.from({ length: w }, (_, x) => (x < edge ? 0.9 : 0.1));
    // Blurry mask: a 16 px ramp centered on the edge.
    const p = Float32Array.from({ length: w }, (_, x) => Math.min(1, Math.max(0, (edge + 8 - x) / 16)));
    const q = guidedFilter(guide, p, w, 1, 4, 1e-4);
    // Across the photo edge the mask gets steeper: more inside, less outside.
    expect(q[edge - 2]!).toBeGreaterThan(p[edge - 2]!);
    expect(q[edge + 2]!).toBeLessThan(p[edge + 2]!);
    expect(q[edge - 2]! - q[edge + 2]!).toBeGreaterThan(p[edge - 2]! - p[edge + 2]! + 0.1);
  });
});

describe('refineMask', () => {
  it('leaves solid areas untouched and only changes the transition band', () => {
    const w = 64;
    const h = 8;
    const mask = new Uint8Array(w * h);
    const guide = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        mask[y * w + x] = x < 32 ? 255 : 0;
        guide.set(x < 30 ? [230, 120, 60, 255] : [20, 30, 200, 255], (y * w + x) * 4);
      }
    const out = refineMask(mask, guide, w, h, { radius: 3, eps: 1e-3, contrast: 1, band: 3 });
    expect(out[4 * w + 2]).toBe(255); // far inside
    expect(out[4 * w + 60]).toBe(0); // far outside
    expect(out[4 * w + 31]).toBeLessThan(255); // the mask edge moves toward the photo edge at x = 30
  });

  it('radius scales with the working size', () => {
    expect(refineOptions(1920, 1280)).toEqual({ radius: 4, eps: 1e-4, contrast: 1.5, band: 3 });
    expect(refineOptions(512, 300).radius).toBe(2);
  });
});
