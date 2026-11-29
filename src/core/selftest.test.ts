import { describe, expect, it } from 'vitest';
import { judgeSelfTest, selfTestImage, thumb16 } from './selftest';

describe('self-test image', () => {
  it('matches the Python definition at sample points', () => {
    const px = selfTestImage();
    const at = (x: number, y: number) => Array.from(px.slice((y * 1024 + x) * 4, (y * 1024 + x) * 4 + 4));
    expect(at(0, 0)).toEqual([0, 0, 200, 255]);
    expect(at(1023, 1023)).toEqual([255, 255, 200, 255]);
    expect(at(512, 512)).toEqual([230, 120, 60, 255]);
    expect(at(812, 512)).toEqual([203, 128, 200, 255]); // just outside the disc (distance 300)
    expect(at(811, 512)).toEqual([230, 120, 60, 255]);
  });
});

describe('judgeSelfTest', () => {
  const ref = Array.from({ length: 256 }, (_, i) => (i % 2 ? 1 : 0));
  it('fails on NaN', () => {
    expect(judgeSelfTest(new Float32Array([0, NaN]), ref, ref, 0.05).ok).toBe(false);
  });
  it('fails on constant output', () => {
    expect(judgeSelfTest(new Float32Array([0.3, 0.3]), ref, ref, 0.05).ok).toBe(false);
  });
  it('fails when far from the reference', () => {
    const bad = ref.map((v) => 1 - v);
    expect(judgeSelfTest(new Float32Array([0, 1]), bad, ref, 0.05).ok).toBe(false);
  });
  it('passes when close to the reference', () => {
    const r = judgeSelfTest(new Float32Array([0, 1]), ref.map((v) => v * 0.99), ref, 0.05);
    expect(r.ok).toBe(true);
  });
  it('thumb16 mean-pools blocks', () => {
    const m = new Float32Array(32 * 32).fill(0.5);
    expect(thumb16(m, 32).every((v) => v === 0.5)).toBe(true);
  });
});
