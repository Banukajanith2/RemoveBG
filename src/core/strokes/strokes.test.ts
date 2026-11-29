import { describe, expect, it } from 'vitest';
import { buildPrompts, eraseStrokes, pathLength, resample, strokeSamples, type Stroke } from './strokes';

const line = (x0: number, x1: number, y = 0, step = 1) => {
  const pts = [];
  for (let x = x0; x <= x1; x += step) pts.push({ x, y });
  return pts;
};

describe('stroke to points', () => {
  it('resample spaces points evenly by arc length, ends included', () => {
    const pts = resample([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 5);
    expect(pts.map((p) => [p.x, p.y])).toEqual([
      [0, 0],
      [5, 0],
      [10, 0],
      [10, 5],
      [10, 10],
    ]);
  });

  it('a click becomes one point', () => {
    expect(strokeSamples([{ x: 3, y: 4 }])).toEqual([{ x: 3, y: 4 }]);
  });

  it('short strokes get the minimum (8) plus end extras', () => {
    const s = strokeSamples(line(0, 100));
    expect(s.length).toBe(8 + 2);
  });

  it('long strokes are capped at 16 plus end extras', () => {
    const s = strokeSamples(line(0, 5000, 0, 5));
    expect(s.length).toBe(16 + 2);
    expect(s[0]).toEqual({ x: 0, y: 0 });
    expect(s[15]).toEqual({ x: 5000, y: 0 });
    expect(s[16]!.x).toBeCloseTo(200, 6); // extra near the start (4%)
  });

  it('medium strokes follow the spacing', () => {
    expect(strokeSamples(line(0, 480, 0, 2)).length).toBe(11 + 2); // 480 / 48 + 1
  });

  it('path length', () => {
    expect(pathLength([{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 3, y: 10 }])).toBe(11);
  });
});

describe('buildPrompts', () => {
  const toSam = (p: { x: number; y: number }) => ({ x: p.x / 2, y: p.y / 2 });

  it('maps to SAM space, keeps labels, and appends the padding point', () => {
    const strokes: Stroke[] = [
      { points: [{ x: 100, y: 50 }], label: 1, radius: 10 },
      { points: [{ x: 400, y: 200 }], label: 0, radius: 10 },
    ];
    const p = buildPrompts(strokes, toSam);
    expect(p.count).toBe(3);
    expect(Array.from(p.coords)).toEqual([50, 25, 200, 100, 0, 0]);
    expect(Array.from(p.labels)).toEqual([1, 0, -1]);
  });

  it('caps the total number of points', () => {
    const strokes: Stroke[] = Array.from({ length: 6 }, (_, i) => ({ points: line(0, 5000, i * 100, 10), label: 1 as const, radius: 5 }));
    const p = buildPrompts(strokes, (q) => q, 48);
    expect(p.count - 1).toBeLessThanOrEqual(48);
    expect(p.labels[p.count - 1]).toBe(-1);
  });
});

describe('eraser', () => {
  const s: Stroke = { points: line(0, 100), label: 1, radius: 5 };

  it('cutting the middle splits a stroke in two', () => {
    const out = eraseStrokes([s], [{ x: 50, y: -10 }, { x: 50, y: 10 }], 5);
    expect(out.length).toBe(2);
    expect(out[0]!.points.at(-1)!.x).toBe(44);
    expect(out[1]!.points[0]!.x).toBe(56);
    expect(out.every((o) => o.label === 1)).toBe(true);
  });

  it('erasing everything removes the stroke', () => {
    expect(eraseStrokes([s], [{ x: -10, y: 0 }, { x: 110, y: 0 }], 3)).toEqual([]);
  });

  it('an eraser far away changes nothing', () => {
    const out = eraseStrokes([s], [{ x: 0, y: 500 }], 20);
    expect(out).toEqual([s]);
  });
});
