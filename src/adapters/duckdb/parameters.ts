/** Binds cell values to a prepared statement's positional parameters. */
import type { DuckDBConnection, DuckDBPreparedStatement, DuckDBType } from '@duckdb/node-api';
import type { DuckDBModule } from '../../duckdb/engine';
import type { CellValue } from '../../shared/types';

const INT32_MAX = 2_147_483_647;

function isJsonText(text: string): boolean {
  if (!/^\s*[[{]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function isNested(duckdb: DuckDBModule, type: DuckDBType): boolean {
  const { DuckDBTypeId: id } = duckdb;
  const nested: readonly number[] = [id.LIST, id.ARRAY, id.STRUCT, id.MAP, id.UNION];
  return nested.includes(type.typeId);
}

/**
 * Nested values travel as JSON text, which DuckDB does not cast to a MAP and reads only loosely as
 * a STRUCT, so it converts the text through its JSON type first.
 */
async function bindNested(connection: DuckDBConnection, prepared: DuckDBPreparedStatement, index: number, text: string, type: DuckDBType): Promise<void> {
  const result = await connection.run(`SELECT $1::JSON::${type.toString()}`, [text]);
  try {
    const value = (await result.getRows())[0]?.[0] ?? null;
    prepared.bindValue(index, value, type);
  } finally {
    result.closeSync();
  }
}

/**
 * Text is bound as a string literal, so DuckDB converts it to the type of the column it meets,
 * exactly as if it were written in quotes; whole numbers stay integers.
 */
export async function bindCells(
  duckdb: DuckDBModule,
  connection: DuckDBConnection,
  prepared: DuckDBPreparedStatement,
  params: readonly CellValue[],
): Promise<void> {
  for (const [offset, value] of params.entries()) {
    const index = offset + 1;
    if (value === null) {
      prepared.bindNull(index);
    } else if (typeof value === 'boolean') {
      prepared.bindBoolean(index, value);
    } else if (typeof value === 'number') {
      if (!Number.isSafeInteger(value)) prepared.bindDouble(index, value);
      else if (Math.abs(value) <= INT32_MAX) prepared.bindInteger(index, value);
      else prepared.bindBigInt(index, BigInt(value));
    } else if (index <= prepared.parameterCount && isJsonText(value) && isNested(duckdb, prepared.parameterType(index))) {
      await bindNested(connection, prepared, index, value, prepared.parameterType(index));
    } else {
      prepared.bindVarchar(index, value);
    }
  }
}
