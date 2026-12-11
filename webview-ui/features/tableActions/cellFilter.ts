/**
 * "Filter by this value": turns the selected cells of one column into a condition for the table's
 * filter bar. The condition goes through the normal, parameterized filter path on the host.
 */
import { MAX_TABLE_FILTERS, type ColumnFilter, type TableQuery } from '../../../src/shared/protocol';
import type { CellValue, ColumnInfo } from '../../../src/shared/types';
import { editorKind } from '../../columnKinds';

export interface CellFilterOption {
  readonly key: string;
  readonly label: string;
  readonly filter: ColumnFilter;
}

const LABEL_VALUE_MAX = 24;
const LABEL_IN_MAX = 3;
/** The host's "in" filter accepts at most this many values. */
const MAX_IN_VALUES = 1000;

function display(value: CellValue): string {
  if (typeof value === 'string') {
    const short = value.length > LABEL_VALUE_MAX ? `${value.slice(0, LABEL_VALUE_MAX - 1)}…` : value;
    return `'${short}'`;
  }
  return String(value);
}

/** JSON and binary values cannot be compared with = reliably (json has no = in PostgreSQL). */
function comparable(info: ColumnInfo | undefined): boolean {
  if (!info) return true;
  const kind = editorKind(info);
  return kind !== 'json' && kind !== 'binary';
}

const option = (column: string, op: ColumnFilter['op'], value: string, label: string): CellFilterOption => ({
  key: `filter-${op}`,
  label: `Filter: ${column} ${label}`,
  filter: { column, op, value },
});

/**
 * Filter choices for the selected values of one column. A single value (or several equal ones) gives
 * = and ≠ plus IS NOT NULL; only NULLs give IS NULL / IS NOT NULL; several distinct values give one IN choice.
 */
export function cellFilterOptions(column: string, info: ColumnInfo | undefined, values: readonly CellValue[]): CellFilterOption[] {
  const distinct = [...new Set(values.filter((v): v is Exclude<CellValue, null> => v !== null))];
  const canCompare = comparable(info);

  // NULLs among several values are left out: IN never matches NULL.
  if (distinct.length > 1) {
    const texts = distinct.map(String);
    // The "in" filter value is comma separated and trimmed, so such values cannot be expressed.
    if (!canCompare || texts.some((t) => t.includes(',') || t.trim() !== t || t === '') || texts.length > MAX_IN_VALUES) {
      return [];
    }
    const shown = distinct.slice(0, LABEL_IN_MAX).map(display).join(', ');
    const more = distinct.length > LABEL_IN_MAX ? `, … ${distinct.length - LABEL_IN_MAX} more` : '';
    return [option(column, 'in', texts.join(','), `IN (${shown}${more})`)];
  }

  if (distinct.length === 0) {
    return [option(column, 'isNull', '', 'IS NULL'), option(column, 'notNull', '', 'IS NOT NULL')];
  }

  const value = distinct[0];
  const equality = canCompare
    ? [option(column, 'eq', String(value), `= ${display(value)}`), option(column, 'neq', String(value), `≠ ${display(value)}`)]
    : [];
  return [...equality, option(column, 'notNull', '', 'IS NOT NULL')];
}

export type AppendFilterResult = { readonly query: TableQuery } | { readonly error: string };

/** Adds a condition to the table's filters, as if the user had added it in the filter bar. */
export function appendFilter(query: TableQuery, filter: ColumnFilter): AppendFilterResult {
  const exists = query.filters.some((f) => f.column === filter.column && f.op === filter.op && f.value === filter.value);
  if (exists) return { error: 'This filter is already applied.' };
  if (query.filters.length >= MAX_TABLE_FILTERS) {
    return { error: `A table can have at most ${MAX_TABLE_FILTERS} filters. Remove one first.` };
  }
  return { query: { ...query, filters: [...query.filters, filter] } };
}
