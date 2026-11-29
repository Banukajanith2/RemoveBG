// Non-destructive edit stack. The original image is never modified: the final alpha is
// recomputed from the auto cut-out mask (optional) and an ordered list of actions, each
// holding a snapshot of the selection it was applied to. Undo and redo swap whole states,
// which is cheap because masks are shared, never mutated.

import { emptyMask, feather, fillHoles, intersect, removeIslands, subtract, toSize, union } from '../core/mask/ops';
import type { Mask } from '../core/mask/upscale';

export interface Cleanup {
  /** Largest hole to fill, as a share of the image area (0 = off). */
  fillHoles: number;
  /** Smallest island to keep, as a share of the image area (0 = off). */
  minIsland: number;
  /** Feather radius in work-resolution pixels. */
  feather: number;
}

export const NO_CLEANUP: Cleanup = { fillHoles: 0, minIsland: 0, feather: 0 };

export interface Region {
  id: number;
  name: string;
  color: string;
  /** Final region mask at work resolution (cleanup already applied). */
  mask: Mask;
  visible: boolean;
}

export interface Action {
  kind: 'remove' | 'keep';
  /** Union of the visible regions when the action was applied. */
  selection: Mask;
  label: string;
}

export interface EditState {
  useCutout: boolean;
  regions: Region[];
  actions: Action[];
}

export const INITIAL_EDITS: EditState = { useCutout: false, regions: [], actions: [] };

export interface History {
  past: EditState[];
  present: EditState;
  future: EditState[];
}

export const newHistory = (s: EditState = INITIAL_EDITS): History => ({ past: [], present: s, future: [] });

export function commit(h: History, next: EditState, limit = 100): History {
  return { past: [...h.past, h.present].slice(-limit), present: next, future: [] };
}

export function undo(h: History): History {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1]!, future: [h.present, ...h.future] };
}

export function redo(h: History): History {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0]!, future: h.future.slice(1) };
}

/** Reset is itself undoable. */
export function reset(h: History): History {
  return commit(h, INITIAL_EDITS);
}

export function applyCleanup(m: Mask, c: Cleanup): Mask {
  const area = m.width * m.height;
  let out = m;
  if (c.minIsland > 0) out = removeIslands(out, Math.round(c.minIsland * area));
  if (c.fillHoles > 0) out = fillHoles(out, Math.round(c.fillHoles * area));
  if (c.feather > 0) out = feather(out, c.feather);
  return out;
}

export function visibleUnion(s: EditState, w: number, h: number): Mask | null {
  const vis = s.regions.filter((r) => r.visible);
  return vis.length ? union(vis.map((r) => r.mask), w, h) : null;
}

/** Applies Remove or Keep to the visible regions. The regions are consumed. */
export function applyAction(s: EditState, kind: Action['kind'], w: number, h: number): EditState {
  const sel = visibleUnion(s, w, h);
  if (!sel) return s;
  const n = s.regions.filter((r) => r.visible).length;
  const label = `${kind === 'remove' ? 'Removed' : 'Kept'} ${n} region${n === 1 ? '' : 's'}`;
  return { ...s, regions: s.regions.filter((r) => !r.visible), actions: [...s.actions, { kind, selection: sel, label }] };
}

export function hasResult(s: EditState): boolean {
  return s.useCutout || s.actions.length > 0;
}

/**
 * The final alpha at work resolution, or null when nothing has been done yet.
 * Without actions the raw cut-out mask is returned as is (no extra resampling).
 */
export function finalAlpha(s: EditState, cutout: Mask | null, w: number, h: number): Mask | null {
  if (!hasResult(s)) return null;
  const base = s.useCutout && cutout ? cutout : null;
  if (!s.actions.length) return base;
  let alpha = base ? toSize(base, w, h) : emptyMask(w, h, 255);
  for (const a of s.actions) alpha = a.kind === 'remove' ? subtract(alpha, a.selection) : intersect(alpha, a.selection);
  return alpha;
}
