/**
 * Runs SQL on a DuckDB connection chunk by chunk, so rows past the limit are never computed and
 * the extension host stays responsive: every engine call runs on a worker thread.
 */
import type { DuckDBConnection, DuckDBPreparedStatement, DuckDBResult } from '@duckdb/node-api';
import type { DuckDBModule } from '../../duckdb/engine';
import type { CellValue, RowSink } from '../../shared/types';
import { blankCommentsAndStrings, isReadOnlyStatement } from '../../sql/statementSafety';
import { duckDbError, DuckDbError, isAbortedTransaction } from './errors';
import { bindCells } from './parameters';
import type { CellConverter } from './values';

export interface StatementContext {
  readonly duckdb: DuckDBModule;
  readonly connection: DuckDBConnection;
  readonly toCell: CellConverter;
  /** Refuse statements that can change data, files or settings. */
  readonly readOnly: boolean;
  /** Throws when ATTACH would open a file that is already open elsewhere in this process. */
  readonly checkAttach: (sql: string) => Promise<void>;
}

export interface RunOptions {
  readonly maxRows: number;
  readonly sink?: RowSink;
  /** True once the query was cancelled or ran out of time. */
  readonly stopped: () => boolean;
}

export interface StatementOutcome {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly CellValue[])[];
  readonly affectedRows: number | null;
  readonly truncated: boolean;
}

const NOTHING: StatementOutcome = { columns: [], rows: [], affectedRows: null, truncated: false };

class StoppedError extends Error {}

function isBlank(sql: string): boolean {
  return /^[\s;]*$/.test(blankCommentsAndStrings(sql)) && !/['"$]/.test(sql);
}

function readOnlyError(): Error {
  return new Error('This connection is read-only, so the statement was not run.');
}

/**
 * The engine's own idea of what a statement is, as a second check after the keyword rules: a
 * read-only file does not stop COPY … TO, ATTACH or INSTALL, which write elsewhere.
 */
function assertReadOnly(ctx: StatementContext, prepared: DuckDBPreparedStatement): void {
  const { StatementType: t } = ctx.duckdb;
  const harmless: readonly number[] = [t.SELECT, t.EXPLAIN, t.TRANSACTION, t.SET, t.VARIABLE_SET, t.PRAGMA, t.MULTI];
  if (!harmless.includes(prepared.statementType)) throw readOnlyError();
}

/**
 * DuckDB answers COMMIT with success even when an earlier error already undid the transaction.
 * Say so instead of letting the user believe the changes were saved.
 */
async function assertCanCommit(connection: DuckDBConnection): Promise<void> {
  try {
    (await connection.run('SELECT 1')).closeSync();
  } catch (error) {
    if (!isAbortedTransaction(duckDbError(error))) throw error;
    (await connection.run('ROLLBACK')).closeSync();
    throw new DuckDbError('The transaction was rolled back: an earlier statement in it failed, so nothing was saved.');
  }
}

/** Reads the result's rows into the sink or the returned list. */
async function readRows(ctx: StatementContext, result: DuckDBResult, options: RunOptions, mayWrite: boolean): Promise<StatementOutcome> {
  const columns = result.columnNames();
  const types = result.columnTypes();
  const { sink } = options;
  const rows: CellValue[][] = [];
  let truncated = false;
  await sink?.columns(columns);
  for (;;) {
    if (options.stopped()) throw new StoppedError();
    const chunk = await result.fetchChunk();
    if (!chunk || chunk.rowCount === 0) break;
    // A statement that writes (WITH … INSERT … SELECT) keeps its changes only if it runs to the end.
    if (truncated) continue;
    for (const values of chunk.getRows()) {
      if (!sink && rows.length >= options.maxRows) {
        truncated = true;
        break;
      }
      const cells = values.map((value, i) => ctx.toCell(value, types[i]));
      if (sink) {
        const pending = sink.row(cells);
        if (pending) await pending;
      } else {
        rows.push(cells);
      }
    }
    if (truncated && !mayWrite) break;
  }
  return { columns, rows, affectedRows: null, truncated };
}

/** Runs a statement whose rows nobody will see to its end. */
async function drain(result: DuckDBResult, options: RunOptions): Promise<void> {
  for (;;) {
    if (options.stopped()) throw new StoppedError();
    const chunk = await result.fetchChunk();
    if (!chunk || chunk.rowCount === 0) return;
  }
}

async function runPrepared(
  ctx: StatementContext,
  prepared: DuckDBPreparedStatement,
  sql: string,
  options: RunOptions,
  shown: boolean,
): Promise<StatementOutcome> {
  const { ResultReturnType, StatementType } = ctx.duckdb;
  if (prepared.statementType === StatementType.TRANSACTION && /\b(?:commit|end)\b/i.test(sql)) {
    await assertCanCommit(ctx.connection);
  }
  if (options.stopped()) throw new StoppedError();
  const result = await prepared.stream();
  try {
    if (result.returnType === ResultReturnType.QUERY_RESULT) {
      if (shown) return await readRows(ctx, result, options, !isReadOnlyStatement(sql, 'duckdb'));
      await drain(result, options);
      return NOTHING;
    }
    return { ...NOTHING, affectedRows: result.returnType === ResultReturnType.CHANGED_ROWS ? result.rowsChanged : null };
  } finally {
    // An unread result blocks the connection until it is closed.
    result.closeSync();
  }
}

/**
 * Runs every statement in `sql` and reports the last one, as the other adapters do. With a sink,
 * the first result set is streamed instead.
 */
export async function runSql(ctx: StatementContext, sql: string, params: readonly CellValue[], options: RunOptions): Promise<StatementOutcome> {
  if (isBlank(sql)) return NOTHING;
  // Before the engine sees it: preparing a statement can already write (EXPORT DATABASE makes its folder).
  if (ctx.readOnly && !isReadOnlyStatement(sql, 'duckdb')) throw readOnlyError();
  try {
    const statements = await ctx.connection.extractStatements(sql);
    let outcome = NOTHING;
    let streamed = false;
    for (let i = 0; i < statements.count; i += 1) {
      const prepared = await statements.prepare(i);
      try {
        if (ctx.readOnly) assertReadOnly(ctx, prepared);
        if (prepared.statementType === ctx.duckdb.StatementType.ATTACH) await ctx.checkAttach(sql);
        // Values belong to the statement with placeholders; with one statement DuckDB checks the count.
        if (params.length > 0 && (statements.count === 1 || prepared.parameterCount > 0)) {
          await bindCells(ctx.duckdb, ctx.connection, prepared, params);
        }
        const shown = options.sink ? !streamed : i === statements.count - 1;
        const next = await runPrepared(ctx, prepared, sql, options, shown);
        if (!options.sink || !streamed) outcome = next;
        streamed ||= next.columns.length > 0;
      } finally {
        prepared.destroySync();
      }
    }
    return outcome;
  } catch (error) {
    if (error instanceof StoppedError) throw error;
    throw isEngineError(error) ? duckDbError(error, sql) : error;
  }
}

/** Errors of the sink or of our own checks keep their message and class; only DuckDB's are translated. */
function isEngineError(error: unknown): boolean {
  return error instanceof Error && !(error instanceof DuckDbError) && /"exception_type"|\bError: |callback|Failed to/.test(error.message);
}
