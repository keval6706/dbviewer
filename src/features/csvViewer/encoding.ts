/** Works out how a text file is encoded and gives bytes in which the CSV separators are single bytes. */
import { isUtf8 } from 'node:buffer';

export interface TextBytes {
  readonly bytes: Buffer;
  readonly encoding: 'UTF-8' | 'UTF-16' | 'Windows-1252';
  readonly decode: (bytes: Buffer, start: number, end: number) => string;
}

/** Windows-1252 differs from Latin-1 in 0x80 to 0x9F only. */
const WINDOWS_1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

const decodeUtf8 = (bytes: Buffer, start: number, end: number): string => bytes.toString('utf8', start, end);
const decodeWindows1252 = (bytes: Buffer, start: number, end: number): string =>
  bytes.toString('latin1', start, end).replace(/[\u0080-\u009f]/g, (c) => WINDOWS_1252[c.charCodeAt(0) - 0x80]);

const fromUtf16 = (bytes: Buffer): TextBytes => ({ bytes: Buffer.from(bytes.toString('utf16le'), 'utf8'), encoding: 'UTF-16', decode: decodeUtf8 });

/** A byte order mark decides; otherwise UTF-8, or the Windows encoding older Excel versions save when the bytes are not valid UTF-8. */
export function readText(bytes: Buffer): TextBytes {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { bytes: bytes.subarray(3), encoding: 'UTF-8', decode: decodeUtf8 };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return fromUtf16(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    const even = bytes.length - (bytes.length % 2);
    return fromUtf16(Buffer.from(bytes.subarray(2, even)).swap16());
  }
  return isUtf8(bytes) ? { bytes, encoding: 'UTF-8', decode: decodeUtf8 } : { bytes, encoding: 'Windows-1252', decode: decodeWindows1252 };
}

const BINARY_CHECK_BYTES = 8192;

/** Text has no zero bytes; a workbook or an archive renamed to .csv does. */
export function looksBinary({ bytes }: TextBytes): boolean {
  return bytes.subarray(0, BINARY_CHECK_BYTES).includes(0);
}
