import { describe, expect, it } from 'vitest';
import { copyText, nodeConnectionId, nodeSqlName } from '../../src/tree/objectNames';
import type { ExplorerNode } from '../../src/tree/explorer';

const scope = { connectionId: 'c1', database: 'app' };
const table: ExplorerNode = { type: 'table', scope, table: { schema: 'public', name: 'Order Items' }, kind: 'table' };
const leaf = (kind: 'column' | 'routine' | 'index', name: string): ExplorerNode => ({
  type: 'leaf', id: `x:${name}`, label: name, icon: 'x', object: { kind, scope, schema: 'sales', name, table: 'orders' },
});

describe('nodeSqlName', () => {
  it('qualifies tables and quotes only the parts that need it', () => {
    expect(nodeSqlName(table, 'postgres')).toBe('public."Order Items"');
    expect(nodeSqlName(table, 'mysql')).toBe('public.`Order Items`');
  });

  it('leaves out the SQLite main schema', () => {
    const t: ExplorerNode = { type: 'table', scope, table: { schema: 'main', name: 'people' }, kind: 'view' };
    expect(nodeSqlName(t, 'sqlite')).toBe('people');
  });

  it('names columns and indexes alone, routines with their schema', () => {
    expect(nodeSqlName(leaf('column', 'select'), 'postgres')).toBe('"select"');
    expect(nodeSqlName(leaf('index', 'people_name'), 'postgres')).toBe('people_name');
    expect(nodeSqlName(leaf('routine', 'total'), 'mysql')).toBe('sales.total');
  });

  it('names schemas and databases', () => {
    expect(nodeSqlName({ type: 'schema', scope, schema: 'Public' }, 'postgres')).toBe('"Public"');
    expect(nodeSqlName({ type: 'database', scope, name: 'app', isDefault: true }, 'postgres')).toBe('app');
  });

  it('has no SQL name for folders and messages', () => {
    expect(nodeSqlName({ type: 'message', text: 'x', isError: false }, 'postgres')).toBeUndefined();
    expect(nodeSqlName({ type: 'leaf', id: 'v', label: 'enum value', icon: 'x' }, 'postgres')).toBeUndefined();
  });
});

describe('copyText', () => {
  it('falls back to the label for leaves without an object', () => {
    expect(copyText({ type: 'leaf', id: 'v', label: 'active', icon: 'x' }, 'postgres')).toBe('active');
  });
});

describe('nodeConnectionId', () => {
  it('finds the connection of tables and object leaves', () => {
    expect(nodeConnectionId(table)).toBe('c1');
    expect(nodeConnectionId(leaf('column', 'id'))).toBe('c1');
    expect(nodeConnectionId({ type: 'connectionFolder', name: 'F' })).toBeUndefined();
  });
});
