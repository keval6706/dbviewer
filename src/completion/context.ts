/** Lightweight SQL context detection for autocomplete. Not a parser; good enough for suggestions. */

export interface TableReference {
  /** Schema written in the query, if any. */
  readonly schema: string | null;
  readonly table: string;
  readonly alias: string | null;
}

export type CompletionContext =
  | { readonly kind: 'table'; readonly schema: string | null }
  | { readonly kind: 'column'; readonly qualifier: string | null }
  | { readonly kind: 'schemaMember'; readonly qualifier: string };

const IDENT = String.raw`(?:"[^"]+"|\x60[^\x60]+\x60|\[[^\]]+\]|[A-Za-z_][\w$]*)`;
const TABLE_KEYWORDS = /\b(from|join|into|update|table)\s+$/i;
const TABLE_WITH_SCHEMA = new RegExp(String.raw`\b(?:from|join|into|update|table)\s+(${IDENT})\.$`, 'i');
const QUALIFIER = new RegExp(String.raw`(${IDENT})\.$`);
const RESERVED = new Set([
  'where', 'on', 'join', 'inner', 'left', 'right', 'full', 'outer', 'cross', 'group', 'order', 'limit',
  'set', 'values', 'as', 'using', 'natural', 'union', 'having', 'returning', 'offset', 'window', 'lateral',
]);

export function unquote(identifier: string): string {
  const first = identifier[0];
  if ((first === '"' || first === '`' || first === '[') && identifier.length >= 2) {
    return identifier.slice(1, -1);
  }
  return identifier;
}

/** Finds `FROM a.b x`, `JOIN b AS y`, `UPDATE c` style references in a statement. */
export function findTableReferences(statement: string): TableReference[] {
  const pattern = new RegExp(
    String.raw`\b(?:from|join|update|into)\s+(${IDENT})(?:\.(${IDENT}))?(?:\s+(?:as\s+)?(${IDENT}))?`,
    'gi',
  );
  const refs: TableReference[] = [];
  for (const match of statement.matchAll(pattern)) {
    const [, first, second, aliasRaw] = match;
    const alias = aliasRaw && !RESERVED.has(aliasRaw.toLowerCase()) ? unquote(aliasRaw) : null;
    refs.push(
      second
        ? { schema: unquote(first), table: unquote(second), alias }
        : { schema: null, table: unquote(first), alias },
    );
  }
  return refs;
}

/** Decides what to suggest from the text of the current statement up to the cursor. */
export function completionContext(textBeforeCursor: string): CompletionContext {
  // Drop the partial word being typed so the checks below see the preceding token.
  const trimmed = textBeforeCursor.replace(/[\w$]*$/, '');
  const schemaMatch = TABLE_WITH_SCHEMA.exec(trimmed);
  if (schemaMatch) {
    return { kind: 'table', schema: unquote(schemaMatch[1]) };
  }
  if (TABLE_KEYWORDS.test(trimmed)) {
    return { kind: 'table', schema: null };
  }
  const qualifier = QUALIFIER.exec(trimmed);
  if (qualifier) {
    return { kind: 'schemaMember', qualifier: unquote(qualifier[1]) };
  }
  return { kind: 'column', qualifier: null };
}
