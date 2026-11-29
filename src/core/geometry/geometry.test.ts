import { describe, expect, it } from 'vitest';
import { clampView, fitView, imageToScreen, panBy, screenToImage, zoomAt, type View } from './view';
import { imageToSam, lowResToMask, samFrame, samToImage, SAM_LOWRES } from './sam';

const close = (a: { x: number; y: number }, b: { x: number; y: number }, d = 6) => {
  expect(a.x).toBeCloseTo(b.x, d);
  expect(a.y).toBeCloseTo(b.y, d);
};

describe('screen <-> image (zoom and pan)', () => {
  it('fit view centers a wide image in a tall viewport', () => {
    const v = fitView(1920, 1080, 800, 800);
    expect(v.scale).toBeCloseTo(800 / 1920, 9);
    expect(v.x).toBeCloseTo(0, 9);
    expect(v.y).toBeCloseTo((800 - 1080 * v.scale) / 2, 9);
    close(screenToImage({ x: 400, y: 400 }, v), { x: 960, y: 540 });
  });

  it('round trips through any view', () => {
    const v: View = { scale: 2.5, x: -317.25, y: 41.5 };
    const p = { x: 1234.5, y: 77.25 };
    close(screenToImage(imageToScreen(p, v), v), p);
  });

  it('zooming keeps the image point under the cursor fixed', () => {
    const v = fitView(1920, 1080, 960, 540); // scale 0.5
    const cursor = { x: 300, y: 200 };
    const before = screenToImage(cursor, v);
    const z = zoomAt(v, 3, cursor, 0.1, 20);
    expect(z.scale).toBeCloseTo(1.5, 9);
    close(screenToImage(cursor, z), before);
  });

  it('zoom is clamped to the allowed range and still anchored', () => {
    const v: View = { scale: 1, x: 0, y: 0 };
    const z = zoomAt(v, 100, { x: 50, y: 50 }, 0.5, 8);
    expect(z.scale).toBe(8);
    close(screenToImage({ x: 50, y: 50 }, z), { x: 50, y: 50 });
  });

  it('panning shifts image coordinates by -delta / scale', () => {
    const v: View = { scale: 2, x: 10, y: 20 };
    const p = screenToImage({ x: 100, y: 100 }, panBy(v, 40, -20));
    close(p, { x: (100 - 50) / 2, y: (100 - 0) / 2 });
  });

  it('zoom then pan then screen to image matches a hand calculation', () => {
    let v = fitView(1000, 500, 500, 250); // scale 0.5, x 0, y 0
    v = zoomAt(v, 4, { x: 250, y: 125 }, 0.1, 20); // scale 2 centered on image (500, 250)
    v = panBy(v, -100, 0);
    // screen (250,125) now shows image x = 500 + 100/2
    close(screenToImage({ x: 250, y: 125 }, v), { x: 550, y: 250 });
  });

  it('clamp keeps part of the image visible', () => {
    const v = clampView({ scale: 1, x: -5000, y: 9000 }, 1000, 800, 500, 400, 48);
    expect(v.x).toBe(48 - 1000);
    expect(v.y).toBe(400 - 48);
  });
});

describe('image <-> SAM 1024 space', () => {
  it('landscape 1920x1280: long side 1024, short side rounded like SAM', () => {
    const f = samFrame(1920, 1280);
    expect([f.w, f.h]).toEqual([1024, 683]);
    close(imageToSam({ x: 1920, y: 1280 }, f), { x: 1024, y: 683 });
    close(imageToSam({ x: 960, y: 640 }, f), { x: 512, y: 341.5 });
  });

  it('portrait 3024x4032 (phone photo)', () => {
    const f = samFrame(3024, 4032);
    expect([f.w, f.h]).toEqual([768, 1024]);
    close(imageToSam({ x: 3024, y: 0 }, f), { x: 768, y: 0 });
  });

  it('small images are scaled up to 1024', () => {
    const f = samFrame(200, 300);
    expect([f.w, f.h]).toEqual([683, 1024]);
  });

  it('round trips', () => {
    const f = samFrame(4000, 2250);
    const p = { x: 1234.5, y: 2000.25 };
    close(samToImage(imageToSam(p, f), f), p, 5);
  });

  it('padding is at the bottom and right, so the origin does not move', () => {
    close(imageToSam({ x: 0, y: 0 }, samFrame(1920, 1080)), { x: 0, y: 0 });
  });
});

describe('SAM 256x256 low-res mask -> original resolution', () => {
  /** Logits that are positive for low-res columns < c (a vertical edge). */
  const edge = (c: number) => {
    const l = new Float32Array(SAM_LOWRES * SAM_LOWRES);
    for (let y = 0; y < SAM_LOWRES; y++) for (let x = 0; x < SAM_LOWRES; x++) l[y * SAM_LOWRES + x] = x < c ? 10 : -10;
    return l;
  };

  it('square image: an edge at low-res column 128 lands at the middle of the original', () => {
    const f = samFrame(2000, 2000);
    const m = lowResToMask(edge(128), f, 2000, 2000);
    expect(m[1000 * 2000 + 990]).toBe(255);
    expect(m[1000 * 2000 + 1010]).toBe(0);
  });

  it('wide image: the padding rows are cropped, the mask covers the full original', () => {
    // 1920x1080 -> 1024x576 in SAM space, low-res rows >= 144 are padding.
    const f = samFrame(1920, 1080);
    const l = new Float32Array(SAM_LOWRES * SAM_LOWRES).fill(-10);
    for (let y = 0; y < 144; y++) for (let x = 0; x < SAM_LOWRES; x++) l[y * SAM_LOWRES + x] = 10; // whole real image
    const m = lowResToMask(l, f, 1920, 1080);
    expect(m.length).toBe(1920 * 1080);
    expect(m.every((v) => v === 255)).toBe(true); // nothing of the padding leaks in
  });

  it('wide image: an edge at low-res x maps to the right original x', () => {
    const f = samFrame(1920, 1080); // 4 low-res px = 16 SAM px = 30 original px
    const m = lowResToMask(edge(64), f, 1920, 1080); // edge at SAM x 256 -> original x 480
    const row = 500 * 1920;
    expect(m[row + 470]).toBe(255);
    expect(m[row + 490]).toBe(0);
  });

  it('can target the work resolution and picks the requested channel by offset', () => {
    const f = samFrame(1920, 1280);
    const two = new Float32Array(2 * SAM_LOWRES * SAM_LOWRES);
    two.fill(-10, 0, SAM_LOWRES * SAM_LOWRES);
    two.fill(10, SAM_LOWRES * SAM_LOWRES);
    const m = lowResToMask(two, f, f.w, f.h, SAM_LOWRES * SAM_LOWRES);
    expect(m.length).toBe(1024 * 683);
    expect(m.every((v) => v === 255)).toBe(true);
  });
});
