import { describe, expect, it } from 'vitest';
import { feather, fillHoles, fragmentation, looksFragmented, removeIslands } from '../core/mask/ops';
import type { Mask } from '../core/mask/upscale';
import { INITIAL_EDITS, applyAction, applyCleanup, commit, finalAlpha, newHistory, redo, reset, undo, type EditState, type Region } from './edits';

/** Builds a mask from rows of '#' (on) and '.' (off). */
const mk = (...rows: string[]): Mask => ({
  width: rows[0]!.length,
  height: rows.length,
  data: Uint8Array.from(rows.join('').split(''), (c) => (c === '#' ? 255 : 0)),
});
const str = (m: Mask) => Array.from({ length: m.height }, (_, y) => Array.from(m.data.slice(y * m.width, (y + 1) * m.width), (v) => (v >= 128 ? '#' : '.')).join(''));

describe('mask cleanup', () => {
  it('fills holes not touching the border', () => {
    const m = mk('#####', '#..##', '#####', '.....');
    expect(str(fillHoles(m, 10))).toEqual(['#####', '#####', '#####', '.....']);
  });

  it('respects the max hole size', () => {
    const m = mk('#####', '#..##', '#####');
    expect(str(fillHoles(m, 1))).toEqual(str(m));
  });

  it('removes small islands and keeps big ones', () => {
    const m = mk('##...', '##..#', '.....');
    expect(str(removeIslands(m, 2))).toEqual(['##...', '##...', '.....']);
  });

  it('feather softens an edge but keeps the interior', () => {
    const m: Mask = { width: 9, height: 1, data: Uint8Array.from([255, 255, 255, 255, 0, 0, 0, 0, 0]) };
    const f = feather(m, 1).data;
    expect(f[0]).toBe(255);
    expect(f[8]).toBe(0);
    expect(f[3]).toBeGreaterThan(f[5]!);
    expect(f[3]).toBeLessThan(255);
  });

  it('fragmentation hint fires for scattered selections', () => {
    const scattered = mk('#.#.#.#', '.......', '#.#.#.#');
    expect(looksFragmented(fragmentation(scattered))).toBe(true);
    expect(looksFragmented(fragmentation(mk('###....', '###....', '.......')))).toBe(false);
  });

  it('applyCleanup combines the steps', () => {
    const m = mk('#####....#', '#..##.....', '#####.....');
    const c = applyCleanup(m, { fillHoles: 0.2, minIsland: 0.05, feather: 0 });
    expect(str(c)).toEqual(['#####.....', '#####.....', '#####.....']);
  });
});

describe('edit stack', () => {
  const region = (id: number, m: Mask, visible = true): Region => ({ id, name: `Region ${id}`, color: '#f00', mask: m, visible });

  it('undo, redo and reset', () => {
    let h = newHistory();
    const a: EditState = { ...INITIAL_EDITS, useCutout: true };
    h = commit(h, a);
    expect(h.present.useCutout).toBe(true);
    h = undo(h);
    expect(h.present.useCutout).toBe(false);
    h = redo(h);
    expect(h.present.useCutout).toBe(true);
    h = reset(h);
    expect(h.present).toEqual(INITIAL_EDITS);
    h = undo(h);
    expect(h.present.useCutout).toBe(true); // reset is undoable
  });

  it('a new commit clears redo', () => {
    let h = commit(newHistory(), { ...INITIAL_EDITS, useCutout: true });
    h = undo(h);
    h = commit(h, { ...INITIAL_EDITS, regions: [] });
    expect(h.future).toEqual([]);
  });

  it('no result before anything is done', () => {
    expect(finalAlpha(INITIAL_EDITS, null, 4, 2)).toBeNull();
  });

  it('remove selected on its own: selected pixels become transparent, the rest stays', () => {
    let s: EditState = { ...INITIAL_EDITS, regions: [region(1, mk('##..', '....'))] };
    s = applyAction(s, 'remove', 4, 2);
    expect(s.regions).toEqual([]);
    expect(str(finalAlpha(s, null, 4, 2)!)).toEqual(['..##', '####']);
  });

  it('keep selected on its own keeps only the union of visible regions', () => {
    let s: EditState = {
      ...INITIAL_EDITS,
      regions: [region(1, mk('#...', '....')), region(2, mk('...#', '....')), region(3, mk('....', '####'), false)],
    };
    s = applyAction(s, 'keep', 4, 2);
    expect(str(finalAlpha(s, null, 4, 2)!)).toEqual(['#..#', '....']);
    expect(s.regions.map((r) => r.id)).toEqual([3]); // hidden regions stay
  });

  it('combines with the auto cut-out: remove extra regions from the result', () => {
    const cutout = mk('####', '####');
    let s: EditState = { ...INITIAL_EDITS, useCutout: true, regions: [region(1, mk('....', '##..'))] };
    expect(finalAlpha(s, cutout, 4, 2)).toBe(cutout); // no actions: the raw mask, untouched
    s = applyAction(s, 'remove', 4, 2);
    expect(str(finalAlpha(s, cutout, 4, 2)!)).toEqual(['####', '..##']);
  });

  it('the cut-out mask is resized to the work resolution when actions apply', () => {
    const cutout: Mask = { width: 2, height: 2, data: new Uint8Array(4).fill(255) };
    const s = applyAction({ ...INITIAL_EDITS, useCutout: true, regions: [region(1, mk('#...', '....'))] }, 'remove', 4, 2);
    const a = finalAlpha(s, cutout, 4, 2)!;
    expect([a.width, a.height]).toEqual([4, 2]);
    expect(str(a)).toEqual(['.###', '####']);
  });
});
