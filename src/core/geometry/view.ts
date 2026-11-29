// Zoom and pan. A View maps image pixels to screen (CSS) pixels relative to the viewport
// element: screen = image * scale + (x, y). All pointer input goes through screenToImage.

export interface Pt {
  x: number;
  y: number;
}

export interface View {
  scale: number;
  x: number;
  y: number;
}

/** Fits the whole image in the viewport (contain), centered. */
export function fitView(imgW: number, imgH: number, vpW: number, vpH: number): View {
  const scale = Math.min(vpW / imgW, vpH / imgH);
  return { scale, x: (vpW - imgW * scale) / 2, y: (vpH - imgH * scale) / 2 };
}

export function screenToImage(p: Pt, v: View): Pt {
  return { x: (p.x - v.x) / v.scale, y: (p.y - v.y) / v.scale };
}

export function imageToScreen(p: Pt, v: View): Pt {
  return { x: p.x * v.scale + v.x, y: p.y * v.scale + v.y };
}

/** Zooms by `factor` keeping the image point under the screen point `p` fixed. */
export function zoomAt(v: View, factor: number, p: Pt, minScale: number, maxScale: number): View {
  const scale = Math.min(maxScale, Math.max(minScale, v.scale * factor));
  const k = scale / v.scale;
  return { scale, x: p.x - (p.x - v.x) * k, y: p.y - (p.y - v.y) * k };
}

export function panBy(v: View, dx: number, dy: number): View {
  return { scale: v.scale, x: v.x + dx, y: v.y + dy };
}

/**
 * Keeps the image from being dragged out of sight: at least `margin` screen pixels of it
 * (or all of it, if smaller) stay inside the viewport on each axis.
 */
export function clampView(v: View, imgW: number, imgH: number, vpW: number, vpH: number, margin = 48): View {
  const axis = (pos: number, size: number, vp: number) => {
    const keep = Math.min(margin, size);
    return Math.min(Math.max(pos, keep - size), vp - keep);
  };
  return { scale: v.scale, x: axis(v.x, imgW * v.scale, vpW), y: axis(v.y, imgH * v.scale, vpH) };
}
