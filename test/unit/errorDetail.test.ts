import { describe, expect, it } from 'vitest';
import { errorDetailOf, errorOffset, formatErrorDetail, lineColumnAt } from '../../src/query/errorDetail';

/** Shaped like pg's DatabaseError. */
function pgError(fields: Record<string, unknown>): Error {
  return Object.assign(new Error(String(fields.message ?? 'boom')), { severity: 'ERROR', code: '42P01', ...fields });
}

describe('errorDetailOf', () => {
  it('reads PostgreSQL fields', () => {
    const detail = errorDetailOf(
      pgError({ message: 'insert violates', code: '23505', detail: 'Key (id)=(1) exists.', hint: 'Use another id', position: '15', schema: 'public', table: 't', column: 'id', constraint: 't_pkey', dataType: undefined }),
    );
    expect(detail).toEqual({
      message: 'insert violates',
      severity: 'ERROR',
      sqlState: '23505',
      detail: 'Key (id)=(1) exists.',
      hint: 'Use another id',
      position: 15,
      schema: 'public',
      table: 't',
      columnName: 'id',
      constraint: 't_pkey',
    });
  });

  it('reads MySQL errno and sqlState', () => {
    const error = Object.assign(new Error('You have an error'), { errno: 1064, sqlState: '42000', sqlMessage: 'You have an error in your SQL syntax', code: 'ER_PARSE_ERROR' });
    expect(errorDetailOf(error)).toEqual({ message: 'You have an error in your SQL syntax', errno: 1064, sqlState: '42000' });
  });

  it('gives only the message for other errors', () => {
    expect(errorDetailOf(new Error('Query cancelled.'))).toEqual({ message: 'Query cancelled.' });
    expect(errorDetailOf('text')).toEqual({ message: 'text' });
    expect(errorDetailOf(null)).toEqual({ message: 'Unexpected error' });
    // A Node error code is not a SQLSTATE.
    expect(errorDetailOf(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }))).toEqual({ message: 'refused' });
  });
});

describe('lineColumnAt', () => {
  it('counts 1-based lines and columns', () => {
    expect(lineColumnAt('ab\ncd', 0)).toEqual({ line: 1, column: 1 });
    expect(lineColumnAt('ab\ncd', 4)).toEqual({ line: 2, column: 2 });
    expect(lineColumnAt('ab\r\ncd', 5)).toEqual({ line: 2, column: 2 });
    expect(lineColumnAt('ab', 99)).toEqual({ line: 1, column: 3 });
  });
});

describe('errorOffset', () => {
  it('maps a 1-based position to a document offset', () => {
    expect(errorOffset(8, 'select fro', 'select fro', 100)).toBe(107);
  });

  it('counts characters, not UTF-16 units', () => {
    // "😀" is one character for PostgreSQL but two units in JavaScript.
    expect(errorOffset(4, "'😀' x", "'😀' x", 0)).toBe(4);
  });

  it('gives up when the statement was rewritten, has no offset, or the position is outside', () => {
    expect(errorOffset(3, 'select $1', 'select :a', 0)).toBeUndefined();
    expect(errorOffset(3, 'select 1', 'select 1', undefined)).toBeUndefined();
    expect(errorOffset(undefined, 'select 1', 'select 1', 0)).toBeUndefined();
    expect(errorOffset(50, 'select 1', 'select 1', 0)).toBeUndefined();
  });
});

describe('formatErrorDetail', () => {
  it('lists the parts the server sent', () => {
    const text = formatErrorDetail({
      message: 'relation "nope" does not exist',
      severity: 'ERROR',
      sqlState: '42P01',
      hint: 'Check the name',
      line: 2,
      column: 6,
      table: 'nope',
    });
    expect(text).toBe('ERROR: relation "nope" does not exist (SQLSTATE 42P01)\nHint: Check the name\nPosition: Line 2, column 6\nObject: table nope');
  });

  it('shows MySQL codes', () => {
    expect(formatErrorDetail({ message: 'Bad', errno: 1064, sqlState: '42000' })).toBe('Bad (SQLSTATE 42000, errno 1064)');
  });
});
