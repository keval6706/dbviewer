import { describe, expect, it } from 'vitest';
import { validateEdits } from '../../src/sql/validateEdits';

const columns = ['id', 'name', 'score'];
const keys = ['id'];

describe('validateEdits', () => {
  it('accepts well-formed updates, inserts and deletes', () => {
    const edits = validateEdits(
      [
        { kind: 'update', key: { id: 1 }, changes: { name: 'x' } },
        { kind: 'insert', values: { name: 'y', score: null } },
        { kind: 'delete', key: { id: 2 } },
      ],
      columns,
      keys,
    );
    expect(edits).toHaveLength(3);
  });

  it('accepts expected values only for the changed columns', () => {
    const [edit] = validateEdits([{ kind: 'update', key: { id: 1 }, changes: { name: 'x' }, expected: { name: 'old' } }], columns, keys);
    expect(edit).toEqual({ kind: 'update', key: { id: 1 }, changes: { name: 'x' }, expected: { name: 'old' } });
    expect(() =>
      validateEdits([{ kind: 'update', key: { id: 1 }, changes: { name: 'x' }, expected: { score: 1 } }], columns, keys),
    ).toThrow(/Unknown column "score" in expected values/);
  });

  it('rejects unknown columns, partial keys and odd values', () => {
    expect(() => validateEdits([{ kind: 'update', key: { id: 1 }, changes: { evil: 1 } }], columns, keys)).toThrow(/Unknown column/);
    expect(() => validateEdits([{ kind: 'delete', key: {} }], columns, keys)).toThrow(/primary key/);
    expect(() => validateEdits([{ kind: 'delete', key: { name: 'a' } }], columns, keys)).toThrow();
    expect(() => validateEdits([{ kind: 'insert', values: { name: { nested: 1 } } }], columns, keys)).toThrow(/Unsupported/);
    expect(() => validateEdits([{ kind: 'insert', values: { score: Infinity } }], columns, keys)).toThrow(/Unsupported/);
    expect(() => validateEdits([{ kind: 'drop' }], columns, keys)).toThrow(/Unknown edit/);
    expect(() => validateEdits('nope', columns, keys)).toThrow(/list/);
  });

  it('refuses edits on tables without a primary key', () => {
    expect(() => validateEdits([{ kind: 'insert', values: {} }], columns, [])).toThrow(/no primary key/);
  });

  it('rejects empty updates', () => {
    expect(() => validateEdits([{ kind: 'update', key: { id: 1 }, changes: {} }], columns, keys)).toThrow(/no changed/);
  });
});
