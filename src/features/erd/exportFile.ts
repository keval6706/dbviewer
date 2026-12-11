import { MAX_PNG_DATA_URL_LENGTH, MAX_SVG_BYTES } from '../../shared/erdProtocol';

/** File extensions the ER diagram exports to. */
export type ExportExtension = 'svg' | 'png' | 'mmd' | 'puml';

/** A file name without path separators or characters Windows refuses, ending in the extension. */
export function safeFileName(name: string, extension: ExportExtension = 'svg'): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^\.+/, '').trim().slice(0, 120);
  return cleaned.endsWith(`.${extension}`) ? cleaned : `${cleaned || 'er-diagram'}.${extension}`;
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

const PNG_PREFIX = 'data:image/png;base64,';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The bytes of a `data:image/png;base64,` URL, or null unless it really holds a PNG of sane size. */
export function decodePngDataUrl(dataUrl: unknown): Buffer | null {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(PNG_PREFIX) || dataUrl.length > MAX_PNG_DATA_URL_LENGTH) {
    return null;
  }
  const base64 = dataUrl.slice(PNG_PREFIX.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    return null;
  }
  const bytes = Buffer.from(base64, 'base64');
  return bytes.length > PNG_SIGNATURE.length && bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) ? bytes : null;
}
