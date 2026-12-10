/** Helpers for showing JSON stored in cells. */

const MAX_TOKENIZE = 2000;

/** True when a cell value is JSON text for an object or array (the cases worth a viewer). */
export function isJsonText(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const text = value.trimStart();
  if (text[0] !== '{' && text[0] !== '[') return false;
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

/** Parses JSON text, or returns undefined when it is not valid JSON. */
export function parseJson(text: string): { readonly value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

export type JsonTokenKind = 'key' | 'string' | 'number' | 'boolean' | 'null' | 'punct' | 'plain';

export interface JsonToken {
  readonly kind: JsonTokenKind;
  readonly text: string;
}

const TOKEN = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false)\b|\b(null)\b|([{}[\],:])|(\s+)|(.)/gy;

/** Splits (the start of) JSON text into colored tokens for one-line display in a grid cell. */
export function tokenizeJson(text: string): JsonToken[] {
  const source = text.length > MAX_TOKENIZE ? text.slice(0, MAX_TOKENIZE) : text;
  const tokens: JsonToken[] = [];
  TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN.exec(source)) !== null) {
    const [, str, colon, num, bool, nul, punct] = match;
    if (str !== undefined) {
      tokens.push({ kind: colon ? 'key' : 'string', text: str });
      if (colon) tokens.push({ kind: 'punct', text: colon });
    } else if (num !== undefined) tokens.push({ kind: 'number', text: num });
    else if (bool !== undefined) tokens.push({ kind: 'boolean', text: bool });
    else if (nul !== undefined) tokens.push({ kind: 'null', text: nul });
    else if (punct !== undefined) tokens.push({ kind: 'punct', text: punct });
    else tokens.push({ kind: 'plain', text: match[0] });
  }
  return tokens;
}
