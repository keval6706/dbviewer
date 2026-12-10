/**
 * Messages between the extension host and the ER diagram webview (kind 'erd').
 * The host validates everything it receives: table ids are looked up in the model it sent,
 * never used to build SQL.
 */
import type { Dialect } from './types';

export interface ErdColumn {
  readonly name: string;
  readonly dataType: string;
  readonly nullable: boolean;
  readonly primaryKey: boolean;
  /** Part of at least one foreign key of this table. */
  readonly foreignKey: boolean;
}

export interface ErdTable {
  /** Unique within one model; see erdTableId. */
  readonly id: string;
  readonly schema: string;
  readonly name: string;
  readonly kind: 'table' | 'view' | 'materializedView' | 'foreignTable';
  readonly columns: readonly ErdColumn[];
}

/** One foreign key, drawn as an edge from the referencing columns to the referenced ones. */
export interface ErdRelation {
  readonly id: string;
  readonly name: string;
  readonly sourceTable: string;
  readonly sourceColumns: readonly string[];
  readonly targetTable: string;
  readonly targetColumns: readonly string[];
}

export interface ErdModel {
  readonly title: string;
  readonly dialect: Dialect;
  readonly schemas: readonly string[];
  readonly tables: readonly ErdTable[];
  readonly relations: readonly ErdRelation[];
  /** Shown above the diagram, e.g. when the table list was capped. */
  readonly warnings: readonly string[];
}

export type ErdHostMessage =
  | { readonly type: 'erdLoading'; readonly title: string }
  | { readonly type: 'erdModel'; readonly model: ErdModel }
  | { readonly type: 'erdError'; readonly error: string }
  /** Result of an SVG export; `path` is null when the user cancelled. */
  | { readonly type: 'erdExported'; readonly path: string | null; readonly error: string | null };

export type ErdWebviewMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'reload' }
  | { readonly type: 'openTable'; readonly tableId: string }
  | { readonly type: 'exportSvg'; readonly svg: string; readonly fileName: string };

/** Largest SVG the host accepts from the webview. */
export const MAX_SVG_BYTES = 30 * 1024 * 1024;

/** A table's id: unambiguous even when names contain dots or slashes. */
export function erdTableId(schema: string, name: string): string {
  return JSON.stringify([schema, name]);
}
