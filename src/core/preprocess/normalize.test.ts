import { describe, expect, it } from 'vitest';
import { rgbaToNCHW } from './normalize';
import { IMAGENET_PREPROCESS, ISNET_PREPROCESS, ISNET_PREPROCESS_HF, MODELS } from '../../models/manifest';

function rgba(pixels: [number, number, number][]): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pixels.length * 4);
  pixels.forEach(([r, g, b], i) => out.set([r, g, b, 255], i * 4));
  return out;
}

describe('rgbaToNCHW', () => {
  it('writes planar channels in R, G, B order', () => {
    const t = rgbaToNCHW(rgba([[10, 20, 30], [40, 50, 60]]), 2, 1, { scale: 1, mean: [0, 0, 0], std: [1, 1, 1] });
    expect(Array.from(t)).toEqual([10, 40, 20, 50, 30, 60]);
  });

  it('ISNet (rembg): divides by the per-image max, then subtracts 0.5', () => {
    // max over all RGB values is 200, alpha is ignored
    const t = rgbaToNCHW(rgba([[0, 100, 200], [50, 50, 50]]), 2, 1, ISNET_PREPROCESS);
    expect(t[0]).toBeCloseTo(-0.5, 6); // R0 = 0/200 - 0.5
    expect(t[2]).toBeCloseTo(0.0, 6); // G0 = 100/200 - 0.5
    expect(t[4]).toBeCloseTo(0.5, 6); // B0 = 200/200 - 0.5
    expect(t[1]).toBeCloseTo(-0.25, 6); // R1 = 50/200 - 0.5
  });

  it('ISNet (rembg): an all-black image does not divide by zero', () => {
    const t = rgbaToNCHW(rgba([[0, 0, 0]]), 1, 1, ISNET_PREPROCESS);
    expect(Array.from(t)).toEqual([-0.5, -0.5, -0.5]);
  });

  it('ISNet HF variant: (x - 128) / 256', () => {
    const t = rgbaToNCHW(rgba([[128, 0, 255]]), 1, 1, ISNET_PREPROCESS_HF);
    expect(t[0]).toBeCloseTo(0, 6);
    expect(t[1]).toBeCloseTo(-0.5, 6);
    expect(t[2]).toBeCloseTo(255 / 256 - 0.5, 6);
  });

  it('ImageNet (BiRefNet): (x / 255 - mean) / std per channel', () => {
    const t = rgbaToNCHW(rgba([[255, 128, 0]]), 1, 1, IMAGENET_PREPROCESS);
    expect(t[0]).toBeCloseTo((1 - 0.485) / 0.229, 5);
    expect(t[1]).toBeCloseTo((128 / 255 - 0.456) / 0.224, 5);
    expect(t[2]).toBeCloseTo((0 - 0.406) / 0.225, 5);
  });

  it('rejects a short input buffer', () => {
    expect(() => rgbaToNCHW(new Uint8ClampedArray(4), 2, 1, ISNET_PREPROCESS)).toThrow();
  });
});

describe('manifest', () => {
  it('every ISNet model uses the rembg preprocessing and a 1024x1024 NCHW input', () => {
    for (const m of MODELS.filter((x) => x.id.startsWith('isnet'))) {
      expect(m.preprocess).toEqual(ISNET_PREPROCESS);
      expect(m.input).toMatchObject({ layout: 'NCHW', width: 1024, height: 1024 });
      expect(m.output.post).toBe('minmax');
      expect(['MIT', 'Apache-2.0']).toContain(m.license);
    }
  });

  it('High quality (BiRefNet) uses ImageNet normalization, sigmoid output, WebGPU only, MIT', () => {
    const m = MODELS.find((x) => x.id === 'birefnet-lite-fp16')!;
    expect(m.preprocess).toEqual(IMAGENET_PREPROCESS);
    expect(m.output.post).toBe('sigmoid');
    expect(m.backends).toEqual(['webgpu']);
    expect(m.license).toBe('MIT');
    expect(m.selfTest?.thumb.length).toBe(256);
  });

  it('served models have pinned sizes and hashes', () => {
    for (const m of MODELS) {
      expect(m.bytes, m.id).toBeGreaterThan(0);
      expect(m.sha256, m.id).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});
