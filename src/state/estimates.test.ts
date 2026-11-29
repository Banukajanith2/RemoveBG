import { describe, expect, it } from 'vitest';
import { estimatedPercent, expectedMs, stepKey } from './estimates';

describe('estimated progress', () => {
  it('is linear up to 90% at the expected time', () => {
    expect(estimatedPercent(0, 4000)).toBe(0);
    expect(estimatedPercent(2000, 4000)).toBe(45);
    expect(estimatedPercent(4000, 4000)).toBe(90);
  });
  it('slows down after the expected time and never reaches 100', () => {
    expect(estimatedPercent(6000, 4000)).toBeGreaterThan(90);
    expect(estimatedPercent(60_000, 4000)).toBe(99);
  });
  it('falls back to defaults without storage (node has no localStorage)', () => {
    expect(expectedMs(stepKey('birefnet-lite-fp16', 'webgpu'))).toBe(15000);
    expect(expectedMs(stepKey('isnet-w8', 'webgpu', 'selftest'))).toBe(6500);
    expect(expectedMs('unknown|wasm')).toBe(5000);
    expect(expectedMs(stepKey('isnet-w8', 'wasm', 'total'))).toBe(5500);
  });
});
