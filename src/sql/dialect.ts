import type { CellValue, Dialect, RowEdit, SqlStatement, TableRef } from '../shared/types';

/** Quotes an identifier so any name (spaces, keywords, quotes) is safe in SQL text. */
export function quoteIdent(dialect: Dialect, name: string): string {
  if (name.length === 0) {
    throw new Error('Identifier must not be empty');
  }
  if (name.includes('\0')) {
    throw new Error('Identifier must not contain NUL characters');
  }
  if (dialect === 'mysql') {
    return '`' + name.replaceAll('`', '``') + '`';
  }
  return '"' + name.replaceAll('"', '""') + '"';
}

export function qualifiedName(dialect: Dialect, table: TableRef): string {
  // SQLite's only schema we expose is "main"; omitting it keeps generated SQL familiar.
  if (dialect === 'sqlite' && table.schema === 'main') {
    return quoteIdent(dialect, table.name);
  }
  return `${quoteIdent(dialect, table.schema)}.${quoteIdent(dialect, table.name)}`;
}

/** Databases whose drivers take `$1`, `$2` …; the others take `?`. */
function usesNumberedPlaceholders(dialect: Dialect): boolean {
  return dialect === 'postgres' || dialect === 'duckdb';
}

/** Placeholder for the parameter at 1-based position `index`. */
export function placeholder(dialect: Dialect, index: number): string {
  return usesNumberedPlaceholders(dialect) ? `$${index}` : '?';
}

export interface PageRequest {
  readonly limit: number;
  readonly offset: number;
  readonly orderBy?: { readonly column: string; readonly descending: boolean };
  /** Unique columns (usually the primary key) appended to ORDER BY so pages never overlap or skip rows. */
  readonly tiebreak?: readonly string[];
  /** Filter condition built by buildFilterWhere; its placeholders start at 1. */
  readonly where?: string;
}

export function buildSelectPage(dialect: Dialect, table: TableRef, page: PageRequest): string {
  if (!Number.isInteger(page.limit) || page.limit <= 0) {
    throw new Error(`Invalid page size: ${page.limit}`);
  }
  if (!Number.isInteger(page.offset) || page.offset < 0) {
    throw new Error(`Invalid page offset: ${page.offset}`);
  }
  const terms = page.orderBy
    ? [`${quoteIdent(dialect, page.orderBy.column)} ${page.orderBy.descending ? 'DESC' : 'ASC'}`]
    : [];
  for (const column of page.tiebreak ?? []) {
    if (column !== page.orderBy?.column) {
      terms.push(`${quoteIdent(dialect, column)} ASC`);
    }
  }
  const order = terms.length ? ` ORDER BY ${terms.join(', ')}` : '';
  const where = page.where ? ` WHERE ${page.where}` : '';
  return `SELECT * FROM ${qualifiedName(dialect, table)}${where}${order} LIMIT ${page.limit} OFFSET ${page.offset}`;
}

export function buildCount(dialect: Dialect, table: TableRef, where?: string): string {
  return `SELECT COUNT(*) FROM ${qualifiedName(dialect, table)}${where ? ` WHERE ${where}` : ''}`;
}

interface Built {
  readonly text: string;
  readonly params: readonly CellValue[];
}

/** Builds `a = $1 AND b IS NULL`, numbering placeholders from `startIndex`. */
function buildWhere(dialect: Dialect, key: Readonly<Record<string, CellValue>>, startIndex: number): Built {
  const entries = Object.entries(key);
  if (entries.length === 0) {
    throw new Error('Refusing to build a statement without a row key; it would affect every row');
  }
  const params: CellValue[] = [];
  const parts = entries.map(([column, value]) => {
    if (value === null) {
      return `${quoteIdent(dialect, column)} IS NULL`;
    }
    params.push(value);
    return `${quoteIdent(dialect, column)} = ${placeholder(dialect, startIndex + params.length - 1)}`;
  });
  return { text: parts.join(' AND '), params };
}

function buildUpdate(dialect: Dialect, table: TableRef, edit: Extract<RowEdit, { kind: 'update' }>): SqlStatement {
  const changes = Object.entries(edit.changes);
  const defaults = edit.defaults ?? [];
  if (changes.length === 0 && defaults.length === 0) {
    throw new Error('Update has no changed columns');
  }
  if (defaults.length > 0 && dialect === 'sqlite') {
    throw new Error('SQLite cannot set a column to DEFAULT in an UPDATE. Enter the value instead.');
  }
  const setParams = changes.map(([, value]) => value);
  const setText = [
    ...changes.map(([column], i) => `${quoteIdent(dialect, column)} = ${placeholder(dialect, i + 1)}`),
    ...defaults.map((column) => `${quoteIdent(dialect, column)} = DEFAULT`),
  ].join(', ');
  // The key wins over an expected value for the same column, so the row is always addressed by its key.
  const where = buildWhere(dialect, { ...edit.expected, ...edit.key }, setParams.length + 1);
  return {
    sql: `UPDATE ${qualifiedName(dialect, table)} SET ${setText} WHERE ${where.text}`,
    params: [...setParams, ...where.params],
    mustAffectRow: true,
  };
}

function buildInsert(dialect: Dialect, table: TableRef, edit: Extract<RowEdit, { kind: 'insert' }>): SqlStatement {
  const entries = Object.entries(edit.values);
  if (entries.length === 0) {
    return { sql: `INSERT INTO ${qualifiedName(dialect, table)} DEFAULT VALUES`, params: [] };
  }
  const columns = entries.map(([column]) => quoteIdent(dialect, column)).join(', ');
  const values = entries.map((_, i) => placeholder(dialect, i + 1)).join(', ');
  return {
    sql: `INSERT INTO ${qualifiedName(dialect, table)} (${columns}) VALUES (${values})`,
    params: entries.map(([, value]) => value),
  };
}

function buildDelete(dialect: Dialect, table: TableRef, edit: Extract<RowEdit, { kind: 'delete' }>): SqlStatement {
  const where = buildWhere(dialect, edit.key, 1);
  return {
    sql: `DELETE FROM ${qualifiedName(dialect, table)} WHERE ${where.text}`,
    params: where.params,
    mustAffectRow: true,
  };
}

export function buildEditStatement(dialect: Dialect, table: TableRef, edit: RowEdit): SqlStatement {
  switch (edit.kind) {
    case 'update':
      return buildUpdate(dialect, table, edit);
    case 'insert':
      return buildInsert(dialect, table, edit);
    case 'delete':
      return buildDelete(dialect, table, edit);
  }
}

/** MySQL has no DEFAULT VALUES clause; it accepts an empty column list instead. */
export function adaptInsertForDialect(dialect: Dialect, statement: SqlStatement): SqlStatement {
  if (dialect === 'mysql' && statement.sql.endsWith(' DEFAULT VALUES')) {
    return { ...statement, sql: statement.sql.replace(/ DEFAULT VALUES$/, ' () VALUES ()') };
  }
  return statement;
}

export function buildEditStatements(dialect: Dialect, table: TableRef, edits: readonly RowEdit[]): SqlStatement[] {
  return edits.map((edit) => adaptInsertForDialect(dialect, buildEditStatement(dialect, table, edit)));
}

function literal(value: CellValue): string {
  if (value === null) {
    return 'NULL';
  }
  if (typeof value === 'number') {
    return String(value);
  }
  if (typeof value === 'boolean') {
    return value ? 'TRUE' : 'FALSE';
  }
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * Renders a statement with its parameters inlined, for the preview the user reviews.
 * This text is only displayed; execution always uses the parameterized form.
 */
export function renderForPreview(dialect: Dialect, statement: SqlStatement): string {
  if (usesNumberedPlaceholders(dialect)) {
    return statement.sql.replace(/\$(\d+)/g, (match, n: string) => {
      const index = Number(n) - 1;
      return index < statement.params.length ? literal(statement.params[index]) : match;
    });
  }
  let next = 0;
  return statement.sql.replace(/\?/g, (match) => {
    const value = statement.params[next];
    next += 1;
    return value === undefined ? match : literal(value);
  });
}

export function rowMissingError(): Error {
  return new Error(
    'A row you edited was changed or deleted by someone else since it was loaded. Reload the table and make your change again.',
  );
}
