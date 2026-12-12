/** Turns DuckDB's errors (reported as JSON, see `errors_as_json`) into readable ones with a position. */

export interface DuckDbErrorFields {
  /** 1-based position in characters of the SQL that was sent, as PostgreSQL reports it. */
  readonly position?: number;
  readonly hint?: string;
  /** DuckDB's error class, e.g. Binder, Constraint, FATAL. */
  readonly type?: string;
}

export class DuckDbError extends Error {
  readonly position?: number;
  readonly hint?: string;
  readonly type?: string;

  constructor(message: string, fields: DuckDbErrorFields = {}) {
    super(message);
    this.name = 'DuckDbError';
    this.position = fields.position;
    this.hint = fields.hint;
    this.type = fields.type;
  }
}

const EXTENSION_HINT =
  'Data Studio never downloads DuckDB extensions by itself. If you want DuckDB to download this one, run INSTALL <name>; LOAD <name>; on a connection that is not read-only.';
const NEEDS_EXTENSION = /requires the extension|exists in the .+ extension|extension ".*" not found|missing extension/i;

type Json = Readonly<Record<string, unknown>>;

/** The structured error inside a message; some errors carry a text prefix before the JSON. */
function structured(message: string): Json | undefined {
  const start = message.indexOf('{"exception_type"');
  if (start < 0) return undefined;
  try {
    const value: unknown = JSON.parse(message.slice(start));
    return typeof value === 'object' && value !== null ? (value as Json) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * DuckDB gives a 0-based byte offset. It can belong to other text than what was sent (the
 * definition of a view in the query), so when the error names something, the name must be there.
 */
function characterPosition(json: Json, sql: string): number | undefined {
  const offset = Number(json.position);
  const bytes = Buffer.from(sql, 'utf8');
  if (typeof json.position !== 'string' || !Number.isInteger(offset) || offset < 0 || offset > bytes.length) return undefined;
  if (typeof json.name === 'string' && json.name !== '') {
    const at = bytes.subarray(offset).toString('utf8').toLowerCase();
    const last = (json.name.split('.').pop() ?? json.name).toLowerCase();
    if (!at.slice(0, json.name.length + last.length + 4).includes(last)) return undefined;
  }
  return [...bytes.subarray(0, offset).toString('utf8')].length + 1;
}

export function duckDbError(error: unknown, sql = ''): DuckDbError {
  if (error instanceof DuckDbError) return error;
  const raw = error instanceof Error ? error.message : String(error);
  const json = structured(raw);
  const text = json ? `${String(json.exception_type)} Error: ${String(json.exception_message)}` : raw;
  return new DuckDbError(text.trim(), {
    type: json ? String(json.exception_type) : /^(\w+) Error:/.exec(raw)?.[1],
    position: json ? characterPosition(json, sql) : undefined,
    hint: NEEDS_EXTENSION.test(text) ? EXTENSION_HINT : undefined,
  });
}

/** After a fatal or internal error DuckDB refuses everything until the database is opened again. */
export function isFatalError(error: DuckDbError): boolean {
  return /^(fatal|internal)$/i.test(error.type ?? '') || /database has been invalidated/i.test(error.message);
}

export function isAbortedTransaction(error: DuckDbError): boolean {
  return /current transaction is aborted/i.test(error.message);
}

/** A readable reason why a file could not be opened. */
export function openError(error: unknown, filePath: string): DuckDbError {
  const plain = duckDbError(error);
  if (/could not set lock|conflicting lock|being used by another process/i.test(plain.message)) {
    const pid = /\(PID (\d+)\)/.exec(plain.message)?.[1];
    return new DuckDbError(
      `${filePath} is locked: another program or VS Code window has it open${pid ? ` (process ${pid})` : ''}. ` +
        'DuckDB lets one program write to a file, or several read it. Close it there and try again, or open it read-only in every program.',
      { type: plain.type },
    );
  }
  if (/not a valid duckdb database/i.test(plain.message)) {
    return new DuckDbError(`${filePath} is not a DuckDB database, or it is damaged.`, { type: plain.type });
  }
  return new DuckDbError(`Could not open ${filePath}: ${plain.message}`, { type: plain.type, hint: plain.hint });
}
