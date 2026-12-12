import type { QueryErrorDetail } from '../shared/types';

type Fields = Readonly<Record<string, unknown>>;

function text(fields: Fields, key: string): string | undefined {
  const value = fields[key];
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function positiveInt(value: unknown): number | undefined {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : undefined;
}

/** Copies only the fields that are set, so the detail stays small and JSON-safe. */
function compact(detail: { [K in keyof QueryErrorDetail]: QueryErrorDetail[K] | undefined }): QueryErrorDetail {
  return Object.fromEntries(Object.entries(detail).filter(([, v]) => v !== undefined)) as unknown as QueryErrorDetail;
}

/**
 * Everything the driver reported about a failed statement: PostgreSQL's severity, SQLSTATE, DETAIL,
 * HINT, position and object names, MySQL's errno and sqlState, or DuckDB's position. Errors that are not from the
 * server (e.g. a cancel) give just the message.
 */
export function errorDetailOf(error: unknown): QueryErrorDetail {
  if (typeof error !== 'object' || error === null) {
    return { message: typeof error === 'string' ? error : 'Unexpected error' };
  }
  const fields = error as Fields;
  const message = text(fields, 'sqlMessage') ?? text(fields, 'message') ?? 'Unexpected error';
  const errno = positiveInt(fields.errno);
  const isMysql = errno !== undefined && text(fields, 'sqlState') !== undefined;
  if (isMysql) {
    return compact({ message, errno, sqlState: text(fields, 'sqlState') });
  }
  if (fields.name === 'DuckDbError') {
    return compact({ message, hint: text(fields, 'hint'), position: positiveInt(fields.position) });
  }
  const isPostgres = typeof fields.severity === 'string' && /^[0-9A-Z]{5}$/.test(String(fields.code ?? ''));
  if (!isPostgres) {
    return { message };
  }
  return compact({
    message,
    severity: text(fields, 'severity'),
    sqlState: text(fields, 'code'),
    detail: text(fields, 'detail'),
    hint: text(fields, 'hint'),
    where: text(fields, 'where'),
    position: positiveInt(fields.position),
    schema: text(fields, 'schema'),
    table: text(fields, 'table'),
    columnName: text(fields, 'column'),
    constraint: text(fields, 'constraint'),
    dataType: text(fields, 'dataType'),
  });
}

/** 1-based line and column of a 0-based offset in `source`; lines split on \n (a \r\n counts as one break). */
export function lineColumnAt(source: string, offset: number): { readonly line: number; readonly column: number } {
  const clamped = Math.max(0, Math.min(offset, source.length));
  const before = source.slice(0, clamped);
  const lastBreak = before.lastIndexOf('\n');
  const line = before.split('\n').length;
  return { line, column: clamped - lastBreak };
}

/**
 * Where a PostgreSQL or DuckDB error position (1-based, in characters of the statement sent) falls in the
 * document, as a 0-based offset. Undefined when the statement sent differs from the one written
 * (e.g. `:name` parameters were rewritten) or the position is outside it.
 */
export function errorOffset(position: number | undefined, sent: string, written: string, statementOffset: number | undefined): number | undefined {
  if (position === undefined || statementOffset === undefined || sent !== written) return undefined;
  // pg counts characters (code points), JavaScript counts UTF-16 units.
  const chars = [...sent];
  if (position - 1 > chars.length) return undefined;
  return statementOffset + chars.slice(0, position - 1).join('').length;
}

/**
 * The detail with the line and column in the document where the server says the error is, and that
 * offset (undefined when it cannot be placed). `statement` is the statement as written, with its
 * document offset; `sent` is the text the driver received.
 */
export function locateErrorDetail(
  documentText: string,
  detail: QueryErrorDetail,
  statement: { readonly sql: string; readonly offset: number | undefined },
  sent: string,
): { readonly detail: QueryErrorDetail; readonly offset: number | undefined } {
  const offset = errorOffset(detail.position, sent, statement.sql, statement.offset);
  return offset === undefined ? { detail, offset } : { detail: { ...detail, ...lineColumnAt(documentText, offset) }, offset };
}

/** The detail as labelled lines, e.g. for the error panel and the log. The message comes first. */
export function formatErrorDetail(detail: QueryErrorDetail): string {
  const code = [detail.sqlState && `SQLSTATE ${detail.sqlState}`, detail.errno !== undefined && `errno ${detail.errno}`].filter(Boolean).join(', ');
  const heading = `${detail.severity ? `${detail.severity}: ` : ''}${detail.message}${code ? ` (${code})` : ''}`;
  const where = detail.line !== undefined ? `Line ${detail.line}, column ${detail.column ?? 1}` : detail.position !== undefined ? `Character ${detail.position}` : undefined;
  const objects = [
    detail.schema && `schema ${detail.schema}`,
    detail.table && `table ${detail.table}`,
    detail.columnName && `column ${detail.columnName}`,
    detail.constraint && `constraint ${detail.constraint}`,
    detail.dataType && `type ${detail.dataType}`,
  ].filter(Boolean);
  const lines = [
    heading,
    detail.detail && `Detail: ${detail.detail}`,
    detail.hint && `Hint: ${detail.hint}`,
    where && `Position: ${where}`,
    objects.length > 0 && `Object: ${objects.join(', ')}`,
    detail.where && `Context: ${detail.where}`,
  ];
  return lines.filter((l): l is string => typeof l === 'string' && l !== '').join('\n');
}
