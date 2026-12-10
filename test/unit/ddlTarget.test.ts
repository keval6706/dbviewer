import { describe, expect, it } from 'vitest';
import { isEditable } from '../../src/features/ddl/generate';
import { describeTarget, parseDdlTarget } from '../../src/features/ddl/target';

const scope = { connectionId: 'c1', database: 'db' };

describe('parseDdlTarget', () => {
  it('reads table and view nodes', () => {
    expect(parseDdlTarget({ type: 'table', scope, table: { schema: 's', name: 'v' }, kind: 'view' })).toEqual({
      kind: 'relation', scope, schema: 's', name: 'v', relation: 'view',
    });
    expect(parseDdlTarget({ type: 'table', scope: { connectionId: 'c1' }, table: { schema: 's', name: 't' }, kind: 'weird' })).toMatchObject({ relation: 'table', scope: { connectionId: 'c1' } });
  });

  it('reads object leaves with routine signatures', () => {
    const target = parseDdlTarget({
      type: 'leaf', id: 'x', label: 'f', icon: 'i',
      object: { kind: 'routine', scope, schema: 's', name: 'f', signature: '(a integer)', routineKind: 'function' },
    });
    expect(target).toEqual({ kind: 'object', scope, object: 'routine', schema: 's', name: 'f', signature: '(a integer)', routineKind: 'function' });
    expect(describeTarget(target!)).toBe('s.f(a integer)');
  });

  it('rejects malformed nodes and table-level objects without a table', () => {
    expect(parseDdlTarget(undefined)).toBeUndefined();
    expect(parseDdlTarget({ type: 'schema', scope, schema: 's' })).toBeUndefined();
    expect(parseDdlTarget({ type: 'table', scope: {}, table: { schema: 's', name: 't' } })).toBeUndefined();
    expect(parseDdlTarget({ type: 'table', scope, table: { schema: '', name: 't' } })).toBeUndefined();
    expect(parseDdlTarget({ type: 'leaf', object: { kind: 'index', scope, schema: 's', name: 'i' } })).toBeUndefined();
    expect(parseDdlTarget({ type: 'leaf', object: { kind: 'column', scope, schema: 's', name: 'c', table: 't' } })).toBeUndefined();
    expect(parseDdlTarget({ type: 'leaf', object: { kind: 'index', scope, schema: 's', name: 'i', table: 't' } })).toMatchObject({ object: 'index', table: 't' });
  });
});

describe('isEditable', () => {
  it('allows views and routines only', () => {
    const relation = (relation: 'table' | 'view' | 'materializedView') => ({ kind: 'relation' as const, scope, schema: 's', name: 'n', relation });
    expect(isEditable(relation('view'))).toBe(true);
    expect(isEditable(relation('materializedView'))).toBe(true);
    expect(isEditable(relation('table'))).toBe(false);
    expect(isEditable({ kind: 'object', scope, object: 'routine', schema: 's', name: 'f' })).toBe(true);
    expect(isEditable({ kind: 'object', scope, object: 'sequence', schema: 's', name: 'q' })).toBe(false);
  });
});
