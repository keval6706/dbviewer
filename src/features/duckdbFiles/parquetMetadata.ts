/**
 * What the Parquet page shows, read from the file's metadata only, so its size does not matter. The
 * shaping is pure and unit-tested; the queries run on the file's connection.
 */
import { duckDbPathLiteral } from '../../adapters/duckdb/dataFile';
import type { DatabaseAdapter } from '../../adapters/types';
import type { ParquetColumn, ParquetPreview, ParquetStats, ParquetSummary } from '../../shared/fileOverviewProtocol';
import type { CellValue } from '../../shared/types';
import { quoteIdent } from '../../sql/dialect';

type Row = readonly CellValue[];

/** No part of the page may hold it up for longer. */
const TIMEOUT_MS = 30_000;
const PREVIEW_ROWS = 20;
/** More would make the table unreadable and slow; Open data shows them all. */
const PREVIEW_COLUMNS = 100;
const PREVIEW_TEXT = 200;

/** A top-level column, with the leaf columns that store it: one, or more for nested types. */
export interface SchemaColumn extends ParquetColumn {
  readonly firstLeaf: number;
  readonly leaves: number;
  readonly nested: boolean;
}

const text = (value: CellValue | undefined): string => (value === null || value === undefined ? '' : String(value));

interface SchemaNode {
  readonly name: string;
  readonly repetition: string;
  readonly children: number;
  readonly type: string;
}

/** Index after the subtree that starts at `start`, and its number of leaves. The schema is a tree written depth first. */
function subtree(nodes: readonly SchemaNode[], start: number): { readonly end: number; readonly leaves: number } {
  let open = 1;
  let leaves = 0;
  let index = start;
  while (open > 0 && index < nodes.length) {
    const { children } = nodes[index];
    open += children - 1;
    if (children === 0) leaves += 1;
    index += 1;
  }
  return { end: index, leaves };
}

/** Top-level columns from rows of (name, repetition_type, num_children, duckdb_type) in file order. Pure. */
export function shapeSchema(rows: readonly Row[]): readonly SchemaColumn[] {
  const nodes = rows.map(([name, repetition, children, type]): SchemaNode => ({
    name: text(name), repetition: text(repetition), children: Number(children ?? 0), type: text(type),
  }));
  const columns: SchemaColumn[] = [];
  let firstLeaf = 0;
  // The first node is the root, which stands for the whole row.
  for (let index = 1; index < nodes.length; ) {
    const node = nodes[index];
    const { end, leaves } = subtree(nodes, index);
    columns.push({ name: node.name, type: node.type, nullable: node.repetition === 'OPTIONAL', firstLeaf, leaves, nested: node.children > 0 || node.repetition === 'REPEATED' });
    firstLeaf += leaves;
    index = end;
  }
  return columns;
}

/**
 * Sizes and null counts per top-level column from rows of (leaf index, compressed bytes, null count).
 * Pure. Null counts of nested columns are left out: the file counts them per part, not per row.
 */
export function shapeStats(columns: readonly SchemaColumn[], leafRows: readonly Row[], codecRows: readonly Row[]): ParquetStats {
  const leaves = new Map(leafRows.map(([id, bytes, nulls]) => [Number(id), { bytes: Number(bytes ?? 0), nulls: nulls === null || nulls === undefined ? null : Number(nulls) }]));
  const stats = columns.map(({ firstLeaf, leaves: count, nested }) => {
    const parts = Array.from({ length: count }, (_, i) => leaves.get(firstLeaf + i));
    return {
      compressedBytes: parts.reduce((sum, part) => sum + (part?.bytes ?? 0), 0),
      nullCount: nested ? null : (parts[0]?.nulls ?? null),
    };
  });
  return { codecs: codecRows.map(([codec]) => text(codec)).filter((codec) => codec !== ''), columns: stats };
}

/** Cuts long values, which can be megabytes of text or nested data. Pure. */
export function previewCell(value: CellValue): CellValue {
  return typeof value === 'string' && value.length > PREVIEW_TEXT ? `${value.slice(0, PREVIEW_TEXT)}…` : value;
}

async function read(adapter: DatabaseAdapter, sql: string): Promise<readonly Row[]> {
  return (await adapter.query(sql, [], { maxRows: Number.MAX_SAFE_INTEGER, timeoutMs: TIMEOUT_MS })).rows;
}

export async function readSummary(adapter: DatabaseAdapter, path: string): Promise<ParquetSummary> {
  const [row] = await read(adapter, `SELECT num_rows, num_row_groups, created_by FROM parquet_file_metadata(${duckDbPathLiteral(path)})`);
  return { rows: Number(row?.[0] ?? 0), rowGroups: Number(row?.[1] ?? 0), createdBy: text(row?.[2]) };
}

export async function readSchema(adapter: DatabaseAdapter, path: string): Promise<readonly SchemaColumn[]> {
  return shapeSchema(await read(adapter, `SELECT name, repetition_type, num_children, duckdb_type FROM parquet_schema(${duckDbPathLiteral(path)}) ORDER BY column_id`));
}

/** Sums over every row group; DuckDB does that, as a file can have millions of column chunks. */
export async function readStats(adapter: DatabaseAdapter, path: string, columns: readonly SchemaColumn[]): Promise<ParquetStats> {
  const metadata = `parquet_metadata(${duckDbPathLiteral(path)})`;
  const leaves = await read(
    adapter,
    `SELECT column_id, sum(total_compressed_size), CASE WHEN count(stats_null_count) = count(*) THEN sum(stats_null_count) END
     FROM ${metadata} GROUP BY column_id`,
  );
  const codecs = await read(adapter, `SELECT compression FROM ${metadata} WHERE compression IS NOT NULL GROUP BY compression ORDER BY sum(total_compressed_size) DESC, compression`);
  return shapeStats(columns, leaves, codecs);
}

export async function readPreview(adapter: DatabaseAdapter, view: string, columns: readonly SchemaColumn[]): Promise<ParquetPreview> {
  const list = columns.length > PREVIEW_COLUMNS ? columns.slice(0, PREVIEW_COLUMNS).map((c) => quoteIdent('duckdb', c.name)).join(', ') : '*';
  const result = await adapter.query(`SELECT ${list} FROM ${quoteIdent('duckdb', view)} LIMIT ${PREVIEW_ROWS}`, [], { maxRows: PREVIEW_ROWS, timeoutMs: TIMEOUT_MS });
  return { columns: result.columns, rows: result.rows.map((row) => row.map(previewCell)), totalColumns: columns.length };
}
