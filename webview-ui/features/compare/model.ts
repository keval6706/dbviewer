/** Pure state helpers for the compare view: one side's picker state and the column defaults. */
import type { CompareColumn, CompareConnection, TableSelection } from '../../../src/shared/compareProtocol';

export interface SideState {
  readonly connectionId: string | null;
  readonly database: string | null;
  readonly schema: string | null;
  readonly table: string | null;
  readonly databases: readonly string[];
  readonly schemas: readonly string[];
  readonly tables: readonly string[];
  readonly columns: readonly CompareColumn[] | null;
  readonly loading: boolean;
  readonly error: string | null;
}

export const EMPTY_SIDE: SideState = {
  connectionId: null,
  database: null,
  schema: null,
  table: null,
  databases: [],
  schemas: [],
  tables: [],
  columns: null,
  loading: false,
  error: null,
};

export function selectionOf(side: SideState): TableSelection | null {
  if (!side.connectionId || !side.schema || !side.table) return null;
  return { connectionId: side.connectionId, database: side.database, schema: side.schema, table: side.table };
}

/** Case-insensitive fallback, the same rule the host uses to pair columns. */
export function findColumn(columns: readonly CompareColumn[], name: string): CompareColumn | undefined {
  const exact = columns.find((c) => c.name === name);
  if (exact) return exact;
  const folded = columns.filter((c) => c.name.toLowerCase() === name.toLowerCase());
  return folded.length === 1 ? folded[0] : undefined;
}

/** Source columns that also exist, comparably, in the target. */
export function commonColumns(source: readonly CompareColumn[], target: readonly CompareColumn[]): string[] {
  return source.filter((c) => c.comparable && findColumn(target, c.name)?.comparable).map((c) => c.name);
}

export function defaultKeys(source: readonly CompareColumn[], target: readonly CompareColumn[]): string[] {
  const keys = source.filter((c) => c.isPrimaryKey);
  return keys.length > 0 && keys.every((c) => c.comparable && findColumn(target, c.name)) ? keys.map((c) => c.name) : [];
}

export function connectionLabel(c: CompareConnection): string {
  return `${c.name} (${c.dialect === 'postgres' ? 'PostgreSQL' : c.dialect === 'mysql' ? 'MySQL' : 'SQLite'})`;
}

export function formatCount(n: number): string {
  return n.toLocaleString();
}

export function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms.toFixed(0)} ms` : `${(ms / 1000).toFixed(1)} s`;
}
