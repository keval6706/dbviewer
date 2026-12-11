/** How grid cells are aligned and colored, from the column's database type or, failing that, its values. */
import type { CellValue } from '../../src/shared/types';
import { editorKind } from '../columnKinds';

export type ValueKind = 'number' | 'boolean' | 'date' | 'text';

/** Rows sampled to guess a column's kind when its type is unknown. */
export const SAMPLE_ROWS = 100;

export function kindOfType(dataType: string): ValueKind {
  switch (editorKind({ dataType })) {
    case 'integer':
    case 'decimal':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'date':
    case 'datetime':
    case 'time':
      return 'date';
    default:
      return 'text';
  }
}

/** Numbers or booleans when every sampled non-NULL value is one; otherwise text. */
function kindOfValues(values: readonly CellValue[]): ValueKind {
  const present = values.filter((v) => v !== null);
  if (present.length === 0) return 'text';
  if (present.every((v) => typeof v === 'number')) return 'number';
  if (present.every((v) => typeof v === 'boolean')) return 'boolean';
  return 'text';
}

/** One kind per column; `types` holds database type names where known. */
export function columnValueKinds(
  types: readonly (string | undefined)[] | undefined,
  rows: readonly (readonly CellValue[])[],
): ValueKind[] {
  const width = Math.max(types?.length ?? 0, rows[0]?.length ?? 0);
  const sample = rows.slice(0, SAMPLE_ROWS);
  return Array.from({ length: width }, (_, col) => {
    const type = types?.[col];
    return type ? kindOfType(type) : kindOfValues(sample.map((r) => r[col] ?? null));
  });
}

const ABBREVIATIONS: readonly (readonly [RegExp, string])[] = [
  [/^character varying/, 'varchar'],
  [/^character\b/, 'char'],
  [/^timestamp(\(\d+\))? with time zone$/, 'timestamptz$1'],
  [/^timestamp(\(\d+\))? without time zone$/, 'timestamp$1'],
  [/^time(\(\d+\))? with time zone$/, 'timetz$1'],
  [/^time(\(\d+\))? without time zone$/, 'time$1'],
  [/^double precision$/, 'double'],
  [/^bit varying/, 'varbit'],
];

/** Compact type name for the column header, e.g. "timestamp with time zone" -> "timestamptz". */
export function shortTypeName(dataType: string): string {
  const type = dataType.trim();
  return ABBREVIATIONS.reduce((name, [pattern, replacement]) => name.replace(pattern, replacement), type);
}
