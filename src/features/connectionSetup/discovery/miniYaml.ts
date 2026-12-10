/**
 * A small YAML reader for the config files Data Studio scans (docker-compose, Rails database.yml,
 * Spring application.yml). It understands block maps and lists, quoted and plain scalars, simple flow
 * lists, block scalars, anchors, aliases and "<<" merges. Every scalar stays a string. Anything it
 * does not understand is skipped rather than reported, because these files are only hints.
 */
export type YamlValue = string | null | YamlValue[] | YamlMap;
export interface YamlMap {
  readonly [key: string]: YamlValue;
}

interface Line {
  readonly indent: number;
  readonly text: string;
}

const MAX_LINES = 20_000;

/** Removes a "#" comment that is outside quotes and starts the line or follows whitespace. */
function stripComment(text: string): string {
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(text[i - 1]))) {
      return text.slice(0, i).trimEnd();
    }
  }
  return text.trimEnd();
}

function toLines(text: string): Line[] {
  return text
    .split(/\r?\n/)
    .slice(0, MAX_LINES)
    .map((raw) => ({ indent: raw.length - raw.trimStart().length, text: stripComment(raw.trim()) }))
    .filter((line) => line.text !== '');
}

const isDash = (text: string): boolean => text === '-' || text.startsWith('- ');
const ENTRY = /^("(?:[^"\\]|\\.)*"|'[^']*'|[^\s"'#\-[{][^:]*?|-[^\s:][^:]*?)\s*:(?:\s+(.*))?$/;

function splitEntry(text: string): { key: string; value: string } | null {
  const match = ENTRY.exec(text);
  return match ? { key: unquote(match[1]), value: (match[2] ?? '').trim() } : null;
}

function unquote(text: string): string {
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    return text.slice(1, -1).replace(/\\(["\\/])/g, '$1').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
  }
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replace(/''/g, "'");
  }
  return text;
}

class Parser {
  private index = 0;
  private readonly anchors = new Map<string, YamlValue>();

  constructor(private readonly lines: Line[]) {}

  document(): YamlValue {
    const first = this.lines[0];
    return first ? this.block(first.indent) : null;
  }

  private block(indent: number): YamlValue {
    const line = this.lines[this.index];
    if (!line || line.indent < indent) return null;
    return isDash(line.text) ? this.list(line.indent) : this.map(line.indent);
  }

  private list(indent: number): YamlValue[] {
    const items: YamlValue[] = [];
    for (let line = this.lines[this.index]; line && line.indent >= indent; line = this.lines[this.index]) {
      if (line.indent > indent || !isDash(line.text)) {
        if (line.indent === indent) break;
        this.index++;
        continue;
      }
      const rest = line.text.slice(1).trimStart();
      if (rest === '') {
        this.index++;
        const next = this.lines[this.index];
        items.push(next && next.indent > indent ? this.block(next.indent) : null);
      } else if (splitEntry(rest) && !rest.startsWith('*')) {
        // "- key: value" starts a map whose keys line up with "key".
        const column = indent + (line.text.length - rest.length);
        (this.lines as Line[])[this.index] = { indent: column, text: rest };
        items.push(this.map(column));
      } else {
        this.index++;
        items.push(this.inline(rest));
      }
    }
    return items;
  }

  private map(indent: number): YamlMap {
    const entries: Record<string, YamlValue> = {};
    const merges: YamlValue[] = [];
    for (let line = this.lines[this.index]; line && line.indent >= indent; line = this.lines[this.index]) {
      if (line.indent === indent && isDash(line.text)) break;
      this.index++;
      const entry = line.indent === indent ? splitEntry(line.text) : null;
      if (!entry) continue;
      const anchored = /^&(\S+)\s*(.*)$/.exec(entry.value);
      const value = this.value(anchored ? anchored[2] : entry.value, indent);
      if (anchored) this.anchors.set(anchored[1], value);
      if (entry.key === '<<') merges.push(value);
      else entries[entry.key] = value;
    }
    // Keys written in the map win over merged ones, whatever their order.
    for (const merged of merges.flatMap((m) => (Array.isArray(m) ? m : [m]))) {
      if (merged && typeof merged === 'object' && !Array.isArray(merged)) {
        for (const [key, value] of Object.entries(merged)) if (!(key in entries)) entries[key] = value;
      }
    }
    return entries;
  }

  private value(text: string, indent: number): YamlValue {
    if (text === '') {
      const next = this.lines[this.index];
      // Compose files often put a list at the same indent as its key.
      const nested = next && (next.indent > indent || (next.indent === indent && isDash(next.text)));
      return nested ? this.block(next.indent) : null;
    }
    if (/^[|>][-+0-9]*$/.test(text)) return this.blockScalar(indent, text.startsWith('|') ? '\n' : ' ');
    return this.inline(text);
  }

  private blockScalar(indent: number, joiner: string): string {
    const parts: string[] = [];
    while (this.lines[this.index] && this.lines[this.index].indent > indent) {
      parts.push(this.lines[this.index].text);
      this.index++;
    }
    return parts.join(joiner);
  }

  private inline(text: string): YamlValue {
    if (text.startsWith('*')) return this.anchors.get(text.slice(1).trim()) ?? null;
    if (text.startsWith('[') && text.endsWith(']')) {
      const body = text.slice(1, -1).trim();
      return body ? body.split(',').map((item) => unquote(item.trim())) : [];
    }
    if (text.startsWith('{') && text.endsWith('}')) {
      const entries = text.slice(1, -1).split(',').map((pair) => splitEntry(pair.trim())).filter((e) => e !== null);
      return Object.fromEntries(entries.map((e) => [e.key, unquote(e.value)]));
    }
    if (text === '~' || text === 'null') return null;
    return unquote(text);
  }
}

/** Parses every document of a YAML file (documents are separated by "---"). */
export function parseYamlDocuments(text: string): YamlValue[] {
  return text
    .split(/^(?:---|\.\.\.)[ \t]*(?:#.*)?$/m)
    .map((doc) => new Parser(toLines(doc)).document())
    .filter((doc) => doc !== null);
}

/** Reads a nested value by path; undefined when any step is missing or not a map. */
export function yamlGet(value: YamlValue | undefined, ...path: string[]): YamlValue | undefined {
  let current: YamlValue | undefined = value;
  for (const key of path) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined;
    current = (current as YamlMap)[key];
  }
  return current;
}

export function isYamlMap(value: YamlValue | undefined): value is YamlMap {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** A scalar as text; numbers and booleans are already strings. Empty for maps, lists and null. */
export function yamlText(value: YamlValue | undefined): string {
  return typeof value === 'string' ? value : '';
}
