/**
 * Writes a query's result to a Parquet file with DuckDB's COPY. This is how an export the user asked
 * for works on read-only connections too, so it does not go through runSql, which refuses COPY there
 * and stays that strict. Only the host's export command reaches this; SQL text cannot. The query
 * itself must be one statement that reads, by the keyword rules and by DuckDB's own parser.
 */
import type { DuckDBPreparedStatement } from '@duckdb/node-api';
import type { CellValue } from '../../shared/types';
import { blankCommentsAndStrings, isReadOnlyStatement } from '../../sql/statementSafety';
import { duckDbLiteral, duckDbPathLiteral } from './dataFile';
import { DuckDbError, duckDbError } from './errors';
import { bindCells } from './parameters';
import type { StatementContext } from './statements';

const NOT_A_READ = 'Only a query that reads data can be written to a Parquet file. This statement could change data, so it was not run.';
const NOT_ONE = 'Only a single query can be written to a Parquet file.';
const NOT_A_QUERY = 'This statement cannot be written to a Parquet file. Use a query such as SELECT … FROM ….';

/** The statement without its closing semicolon and what follows it. Pure, unit-tested. */
export function withoutTerminator(sql: string): string {
  const end = /[\s;]*$/.exec(blankCommentsAndStrings(sql))?.index ?? sql.length;
  // Blanked text also hides a closing quote, so cut only at a semicolon, never inside the query.
  const semicolon = blankCommentsAndStrings(sql).indexOf(';', end);
  return semicolon < 0 ? sql : sql.slice(0, semicolon);
}

/** Pure, unit-tested. The line breaks keep a closing `-- comment` from swallowing the rest. */
export function copyToParquetSql(query: string, path: string): string {
  return `COPY (\n${query}\n) TO ${duckDbLiteral(path)} (FORMAT parquet, COMPRESSION zstd)`;
}

/** Prepares the only statement in `sql`, with errors that point into it. */
async function prepareOne(ctx: StatementContext, sql: string): Promise<DuckDBPreparedStatement> {
  try {
    const statements = await ctx.connection.extractStatements(sql);
    if (statements.count !== 1) throw new DuckDbError(NOT_ONE);
    return await statements.prepare(0);
  } catch (error) {
    throw duckDbError(error, sql);
  }
}

/** The query, checked: one statement, reading only, of a type that has rows. */
async function checkedQuery(ctx: StatementContext, sql: string): Promise<string> {
  // First, because preparing some statements already writes (EXPORT DATABASE makes its folder).
  if (!isReadOnlyStatement(sql, 'duckdb')) throw new Error(NOT_A_READ);
  const query = withoutTerminator(sql);
  const { SELECT, MULTI } = ctx.duckdb.StatementType;
  const prepared = await prepareOne(ctx, query);
  try {
    // DuckDB turns a PIVOT without an IN list into several steps, reported as MULTI.
    if (prepared.statementType !== SELECT && prepared.statementType !== MULTI) throw new Error(NOT_A_QUERY);
  } finally {
    prepared.destroySync();
  }
  return query;
}

/** A PIVOT that runs in several steps does not report how many rows it wrote, but the file does. */
async function writtenRows(ctx: StatementContext, path: string): Promise<number> {
  const result = await ctx.connection.run(`SELECT num_rows FROM parquet_file_metadata(${duckDbPathLiteral(path)})`);
  try {
    return Number((await result.getRows())[0]?.[0] ?? 0);
  } finally {
    result.closeSync();
  }
}

/**
 * Runs the query and writes every row to `path`, replacing it if it exists; returns the row count.
 * A failed or interrupted run can leave a partial file, which the caller removes.
 */
export async function copyToParquet(
  ctx: StatementContext,
  sql: string,
  params: readonly CellValue[],
  path: string,
  stopped: () => boolean,
): Promise<number> {
  const copy = copyToParquetSql(await checkedQuery(ctx, sql), path);
  const prepared = await prepareOne(ctx, copy).catch((error: unknown) => {
    // The query alone was fine, so it is one COPY does not take, such as PRAGMA table_info(t).
    throw error instanceof DuckDbError && error.type === 'Parser' ? new Error(NOT_A_QUERY) : error;
  });
  try {
    if (params.length > 0) await bindCells(ctx.duckdb, ctx.connection, prepared, params);
    if (stopped()) throw new Error('Stopped');
    const result = await prepared.run();
    const { returnType, rowsChanged } = result;
    result.closeSync();
    return returnType === ctx.duckdb.ResultReturnType.CHANGED_ROWS ? rowsChanged : await writtenRows(ctx, path);
  } catch (error) {
    throw duckDbError(error);
  } finally {
    prepared.destroySync();
  }
}
