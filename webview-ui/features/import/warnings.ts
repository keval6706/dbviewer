import type { ColumnSource, RawValue } from '../../../src/shared/importProtocol';
import type { ColumnInfo } from '../../../src/shared/types';
import { editorKind, validateValue } from '../../columnKinds';

export interface ColumnWarning {
  /** Preview rows whose value does not fit. */
  readonly count: number;
  /** First problem, with its row number. */
  readonly message: string | null;
}

const NONE: ColumnWarning = { count: 0, message: null };
const BOOLEAN_TEXT = /^(true|t|yes|y|1|on|false|f|no|n|0|off)$/i;

/** The value as the host will send it: empty text may become NULL; boolean words become true/false. */
function normalise(column: ColumnInfo, value: RawValue, emptyAsNull: boolean): string | null {
  if (value === null || (emptyAsNull && value === '')) return null;
  if (editorKind(column) === 'boolean' && BOOLEAN_TEXT.test(value.trim())) {
    return /^(true|t|yes|y|1|on)$/i.test(value.trim()) ? 'true' : 'false';
  }
  return value;
}

/** Checks the preview values a column would receive against its type and NOT NULL. */
export function columnWarning(
  column: ColumnInfo,
  source: ColumnSource,
  preview: readonly (readonly RawValue[])[],
  emptyAsNull: boolean,
): ColumnWarning {
  switch (source.kind) {
    case 'skip':
      return !column.nullable && column.defaultValue === null && !column.isPrimaryKey
        ? { count: 1, message: 'NOT NULL without a default: every row will fail unless a trigger fills it' }
        : NONE;
    case 'null':
      return column.nullable ? NONE : { count: 1, message: 'This column cannot be NULL' };
    case 'constant': {
      const problem = validateValue(column, normalise(column, source.value, false));
      return problem ? { count: 1, message: problem } : NONE;
    }
    case 'file': {
      let count = 0;
      let message: string | null = null;
      preview.forEach((row, i) => {
        const problem = validateValue(column, normalise(column, row[source.index] ?? null, emptyAsNull));
        if (problem) {
          count++;
          message ??= `Row ${i + 1}: ${problem}`;
        }
      });
      return { count, message };
    }
  }
}
