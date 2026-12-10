/**
 * Turns the user's choice of key and compared columns into a validated plan. Pure.
 * Columns are matched by name between the two tables: exactly first, then ignoring case,
 * so a PostgreSQL "id" matches a MySQL "ID".
 */
import type { ColumnInfo } from '../../shared/types';
import { combineKinds, isBinaryType, kindOfType, type KeyKind, type ValueKind } from './values';

export interface KeyPlan {
  readonly source: string;
  readonly target: string;
  readonly kind: KeyKind;
  /** Either side may hold NULL keys, which are skipped and counted. */
  readonly nullable: boolean;
}

export interface ValuePlan {
  readonly source: string;
  readonly target: string;
  readonly kind: ValueKind;
  /** Kind of the target column, used to render literals in the sync script. */
  readonly targetKind: ValueKind;
}

export interface ComparePlan {
  readonly keys: readonly KeyPlan[];
  readonly values: readonly ValuePlan[];
}

export interface ColumnChoice {
  readonly keyColumns: readonly string[];
  readonly columns: readonly string[];
}

/** Finds a column by exact name, then by a unique case-insensitive match. */
export function matchColumn(columns: readonly ColumnInfo[], name: string): ColumnInfo | undefined {
  const exact = columns.find((c) => c.name === name);
  if (exact) return exact;
  const folded = columns.filter((c) => c.name.toLowerCase() === name.toLowerCase());
  return folded.length === 1 ? folded[0] : undefined;
}

/** Source primary-key columns that also exist in the target. Empty if any is missing. */
export function defaultKeyColumns(source: readonly ColumnInfo[], target: readonly ColumnInfo[]): string[] {
  const keys = source.filter((c) => c.isPrimaryKey);
  return keys.length > 0 && keys.every((c) => matchColumn(target, c.name)) ? keys.map((c) => c.name) : [];
}

/** Source columns present in the target that can be compared, minus the keys. */
export function defaultCompareColumns(source: readonly ColumnInfo[], target: readonly ColumnInfo[], keys: readonly string[]): string[] {
  return source
    .filter((c) => !keys.includes(c.name) && !isBinaryType(c.dataType))
    .filter((c) => {
      const other = matchColumn(target, c.name);
      return other !== undefined && !isBinaryType(other.dataType);
    })
    .map((c) => c.name);
}

function pair(source: readonly ColumnInfo[], target: readonly ColumnInfo[], name: string): [ColumnInfo, ColumnInfo] {
  const s = source.find((c) => c.name === name);
  if (!s) throw new Error(`Column "${name}" does not exist in the source table`);
  const t = matchColumn(target, name);
  if (!t) throw new Error(`Column "${name}" does not exist in the target table`);
  if (isBinaryType(s.dataType) || isBinaryType(t.dataType)) {
    throw new Error(`Column "${name}" is binary; binary columns cannot be compared`);
  }
  return [s, t];
}

function keyPlan(source: readonly ColumnInfo[], target: readonly ColumnInfo[], name: string): KeyPlan {
  const [s, t] = pair(source, target, name);
  const sNumeric = kindOfType(s.dataType) === 'numeric';
  const tNumeric = kindOfType(t.dataType) === 'numeric';
  if (sNumeric !== tNumeric) {
    throw new Error(`Key column "${name}" is a number on one side (${sNumeric ? s.dataType : t.dataType}) and not on the other (${sNumeric ? t.dataType : s.dataType}); their rows cannot be matched in order`);
  }
  return { source: s.name, target: t.name, kind: sNumeric ? 'numeric' : 'text', nullable: s.nullable || t.nullable };
}

function valuePlan(source: readonly ColumnInfo[], target: readonly ColumnInfo[], name: string): ValuePlan {
  const [s, t] = pair(source, target, name);
  const targetKind = kindOfType(t.dataType);
  return { source: s.name, target: t.name, kind: combineKinds(kindOfType(s.dataType), targetKind), targetKind };
}

function unique(names: readonly string[]): string[] {
  return [...new Set(names)];
}

/** Validates the choice against both tables' columns; throws a user-facing message when it is unusable. */
export function buildPlan(source: readonly ColumnInfo[], target: readonly ColumnInfo[], choice: ColumnChoice): ComparePlan {
  const keyNames = unique(choice.keyColumns);
  if (keyNames.length === 0) {
    throw new Error('Choose at least one key column. Keys identify the same row in both tables; the primary key is usual.');
  }
  const keys = keyNames.map((name) => keyPlan(source, target, name));
  const values = unique(choice.columns)
    .filter((name) => !keyNames.includes(name))
    .map((name) => valuePlan(source, target, name));
  return { keys, values };
}
