import { MAX_SVG_BYTES } from '../../shared/erdProtocol';

/** A file name without path separators or characters Windows refuses. */
export function safeFileName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^\.+/, '').trim().slice(0, 120);
  return cleaned.endsWith('.svg') ? cleaned : `${cleaned || 'er-diagram'}.svg`;
}

/** Accepts only a standalone SVG document of sane size, without scripts. */
export function validateSvg(svg: unknown): string | null {
  if (typeof svg !== 'string' || svg.length === 0 || Buffer.byteLength(svg, 'utf8') > MAX_SVG_BYTES) {
    return null;
  }
  const head = svg.trimStart();
  if (!head.startsWith('<svg') && !head.startsWith('<?xml')) {
    return null;
  }
  // Text is escaped by the exporter, so `<` only opens tags here; refuse scripts and event handlers.
  return /<script|<foreignObject|<[^>]*\son\w+\s*=/i.test(svg) ? null : svg;
}
