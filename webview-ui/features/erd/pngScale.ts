/** Size limits of the PNG export. Pure, unit-tested. */

/** Browsers refuse canvases wider or taller than this, and very large areas run out of memory. */
export const MAX_CANVAS_SIDE = 16_384;
export const MAX_CANVAS_AREA = 120_000_000;

/** The largest scale up to `preferred` at which a `width` × `height` image still fits a canvas. */
export function pngScale(width: number, height: number, preferred = 2): number {
  if (width <= 0 || height <= 0) return preferred;
  const bySide = MAX_CANVAS_SIDE / Math.max(width, height);
  const byArea = Math.sqrt(MAX_CANVAS_AREA / (width * height));
  return Math.min(preferred, bySide, byArea);
}
