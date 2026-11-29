// Brush strokes and their conversion to SAM point prompts.

import type { Pt } from '../geometry/view';

export interface Stroke {
  /** Image pixel coordinates. */
  points: Pt[];
  /** 1 = include ("this area"), 0 = exclude ("not this area"). */
  label: 0 | 1;
  /** Brush radius in image pixels (for drawing and the eraser). */
  radius: number;
}

export function pathLength(pts: Pt[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
  return len;
}

/** Point at arc-length fraction t (0..1) along the path. */
export function pointAt(pts: Pt[], t: number): Pt {
  if (pts.length === 1) return { ...pts[0]! };
  const target = Math.min(Math.max(t, 0), 1) * pathLength(pts);
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (acc + seg >= target && seg > 0) {
      const k = (target - acc) / seg;
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
    }
    acc += seg;
  }
  return { ...pts[pts.length - 1]! };
}

/** n points evenly spaced by arc length, including both ends. */
export function resample(pts: Pt[], n: number): Pt[] {
  if (!pts.length) return [];
  if (n <= 1 || pts.length === 1) return [{ ...pts[0]! }];
  return Array.from({ length: n }, (_, i) => pointAt(pts, i / (n - 1)));
}

export interface SampleOptions {
  /** Target spacing between samples, in the same units as the points. */
  spacing: number;
  min: number;
  max: number;
  /** Arc-length fractions of extra points near the ends (helps anchor the stroke ends). */
  endExtras: number[];
}

export const DEFAULT_SAMPLING: SampleOptions = { spacing: 48, min: 8, max: 16, endExtras: [0.04, 0.96] };

/**
 * Turns one stroke path into prompt points: evenly spaced (clamped to min..max), plus a
 * few extra points near the ends. A click or a tiny stroke becomes a single point.
 */
export function strokeSamples(pts: Pt[], opt: SampleOptions = DEFAULT_SAMPLING): Pt[] {
  if (!pts.length) return [];
  const len = pathLength(pts);
  if (len < opt.spacing / 4) return [{ ...pts[pts.length - 1]! }];
  const n = Math.min(opt.max, Math.max(opt.min, Math.round(len / opt.spacing) + 1));
  return [...resample(pts, n), ...opt.endExtras.map((t) => pointAt(pts, t))];
}

export interface Prompts {
  coords: Float32Array;
  labels: Float32Array;
  count: number;
}

/**
 * Builds SAM decoder inputs from strokes. `toSam` maps image to SAM 1024 coordinates.
 * The total is capped at `maxPoints` (each stroke shrinks proportionally). A padding point
 * (0, 0) with label -1 is appended, as the SAM ONNX decoder expects when no box is given.
 */
export function buildPrompts(strokes: Stroke[], toSam: (p: Pt) => Pt, maxPoints = 48, opt: SampleOptions = DEFAULT_SAMPLING): Prompts {
  const per = strokes.map((s) => strokeSamples(s.points.map(toSam), opt));
  const total = per.reduce((a, p) => a + p.length, 0);
  if (total > maxPoints) {
    const k = maxPoints / total;
    for (let i = 0; i < per.length; i++) {
      const pts = per[i]!;
      const keep = Math.max(1, Math.floor(pts.length * k));
      if (keep < pts.length) per[i] = resample(strokes[i]!.points.map(toSam), keep);
    }
  }
  const flat: { p: Pt; label: number }[] = [];
  per.forEach((pts, i) => pts.forEach((p) => flat.push({ p, label: strokes[i]!.label })));
  flat.push({ p: { x: 0, y: 0 }, label: -1 });
  const coords = new Float32Array(flat.length * 2);
  const labels = new Float32Array(flat.length);
  flat.forEach((f, i) => {
    coords[i * 2] = f.p.x;
    coords[i * 2 + 1] = f.p.y;
    labels[i] = f.label;
  });
  return { coords, labels, count: flat.length };
}

function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0;
  t = Math.min(1, Math.max(0, t));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

function nearPath(p: Pt, path: Pt[], r: number): boolean {
  if (path.length === 1) return Math.hypot(p.x - path[0]!.x, p.y - path[0]!.y) <= r;
  for (let i = 1; i < path.length; i++) if (distToSegment(p, path[i - 1]!, path[i]!) <= r) return true;
  return false;
}

/**
 * Removes the parts of strokes that lie within `radius` of the eraser path. A stroke cut
 * in the middle becomes two strokes. Pieces with no points left are dropped.
 */
export function eraseStrokes(strokes: Stroke[], eraser: Pt[], radius: number): Stroke[] {
  if (!eraser.length) return strokes;
  const out: Stroke[] = [];
  for (const s of strokes) {
    let piece: Pt[] = [];
    for (const p of s.points) {
      if (nearPath(p, eraser, radius)) {
        if (piece.length) out.push({ ...s, points: piece });
        piece = [];
      } else piece.push(p);
    }
    if (piece.length) out.push({ ...s, points: piece });
  }
  return out;
}
