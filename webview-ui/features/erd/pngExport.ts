/** Renders the SVG export onto a canvas to produce a PNG. */
import { pngScale } from './pngScale';
import { svgSize } from './svgExport';

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The diagram image could not be drawn.'));
    image.src = url;
  });
}

/** A `data:image/png;base64,` URL of the SVG drawn at twice its size (less when that would be too large). */
export async function renderPng(svg: string): Promise<string> {
  const { width, height } = svgSize(svg);
  if (width <= 0 || height <= 0) {
    throw new Error('The diagram has no size.');
  }
  const scale = pngScale(width, height);
  const image = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(width * scale));
  canvas.height = Math.max(1, Math.floor(height * scale));
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('This window cannot draw images.');
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}
