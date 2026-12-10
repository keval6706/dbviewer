/**
 * Messages between the host and the "compare" webview (Compare Data).
 * The host validates every incoming message; ids and names from the webview are checked against
 * the saved connections and the database catalog before use.
 */
import type { CellValue, Dialect } from './types';

export type CompareSide = 'source' | 'target';
export type OptionLevel = 'databases' | 'schemas' | 'tables';

export interface CompareConnection {
  readonly id: string;
  readonly name: string;
  readonly dialect: Dialect;
  readonly environment: 'none' | 'development' | 'staging' | 'production';
  readonly readOnly: boolean;
}

/** A table on one side. `database` is only used for PostgreSQL; null means the connection's default. */
export interface TableSelection {
  readonly connectionId: string;
  readonly database: string | null;
  readonly schema: string;
  readonly table: string;
}

export interface CompareColumn {
  readonly name: string;
  readonly dataType: string;
  readonly isPrimaryKey: boolean;
  /** Binary columns arrive as previews and cannot be compared. */
  readonly comparable: boolean;
}

export interface ChangedRowView {
  readonly source: readonly CellValue[];
  readonly target: readonly CellValue[];
  readonly changed: readonly number[];
}

export interface CompareCounts {
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  readonly same: number;
  readonly sourceRows: number;
  readonly targetRows: number;
  readonly nullKeysSource: number;
  readonly nullKeysTarget: number;
}

export interface CompareResultView {
  /** Key columns (source names), then compared columns: the layout of every row below. */
  readonly keyColumns: readonly string[];
  readonly valueColumns: readonly string[];
  readonly added: readonly (readonly CellValue[])[];
  readonly removed: readonly (readonly CellValue[])[];
  readonly changed: readonly ChangedRowView[];
  readonly counts: CompareCounts;
  /** Rows per tab sent to the view; counts are always complete. */
  readonly displayLimit: number;
  /** Set when a table had more rows than dataStudio.compare.maxRows. */
  readonly truncatedNote: string | null;
  /** Null when a sync script can be generated. */
  readonly syncBlockedReason: string | null;
  readonly durationMs: number;
}

export type CompareHostMessage =
  | {
      readonly type: 'init';
      readonly connections: readonly CompareConnection[];
      readonly source: TableSelection | null;
      readonly maxRows: number;
    }
  | {
      readonly type: 'options';
      readonly requestId: number;
      readonly side: CompareSide;
      readonly level: OptionLevel;
      readonly items: readonly string[];
      readonly error: string | null;
    }
  | {
      readonly type: 'columns';
      readonly requestId: number;
      readonly side: CompareSide;
      readonly columns: readonly CompareColumn[];
      readonly error: string | null;
    }
  | { readonly type: 'progress'; readonly sourceRows: number; readonly targetRows: number }
  | { readonly type: 'result'; readonly result: CompareResultView }
  | { readonly type: 'compareError'; readonly error: string }
  | { readonly type: 'scriptStatus'; readonly ok: boolean; readonly message: string };

export type CompareWebviewMessage =
  | { readonly type: 'ready' }
  | {
      readonly type: 'listOptions';
      readonly requestId: number;
      readonly side: CompareSide;
      readonly level: OptionLevel;
      readonly connectionId: string;
      readonly database: string | null;
      readonly schema: string | null;
    }
  | { readonly type: 'listColumns'; readonly requestId: number; readonly side: CompareSide; readonly selection: TableSelection }
  | {
      readonly type: 'compare';
      readonly source: TableSelection;
      readonly target: TableSelection;
      readonly keyColumns: readonly string[];
      readonly columns: readonly string[];
    }
  | { readonly type: 'cancel' }
  | { readonly type: 'generateScript' };
