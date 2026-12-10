import { describe, expect, it } from 'vitest';
import { completionContext, findTableReferences } from '../../src/completion/context';

describe('completionContext', () => {
  it('suggests tables after FROM/JOIN/UPDATE/INTO', () => {
    expect(completionContext('select * from ')).toEqual({ kind: 'table', schema: null });
    expect(completionContext('select * from us')).toEqual({ kind: 'table', schema: null });
    expect(completionContext('select * from a join ')).toEqual({ kind: 'table', schema: null });
    expect(completionContext('update ')).toEqual({ kind: 'table', schema: null });
  });

  it('suggests tables within a schema after FROM schema.', () => {
    expect(completionContext('select * from public.')).toEqual({ kind: 'table', schema: 'public' });
    expect(completionContext('select * from "My Schema".or')).toEqual({ kind: 'table', schema: 'My Schema' });
  });

  it('treats other dotted names as alias or table qualifiers', () => {
    expect(completionContext('select u.')).toEqual({ kind: 'schemaMember', qualifier: 'u' });
    expect(completionContext('select u.na')).toEqual({ kind: 'schemaMember', qualifier: 'u' });
  });

  it('defaults to columns', () => {
    expect(completionContext('select ')).toEqual({ kind: 'column', qualifier: null });
    expect(completionContext('select * from t where ')).toEqual({ kind: 'column', qualifier: null });
  });
});

describe('findTableReferences', () => {
  it('finds tables with schemas and aliases', () => {
    const refs = findTableReferences(
      'select * from public.users u join orders as o on o.user_id = u.id left join `items` where 1',
    );
    expect(refs).toEqual([
      { schema: 'public', table: 'users', alias: 'u' },
      { schema: null, table: 'orders', alias: 'o' },
      { schema: null, table: 'items', alias: null },
    ]);
  });

  it('ignores keywords that look like aliases', () => {
    expect(findTableReferences('select * from users where id = 1')).toEqual([
      { schema: null, table: 'users', alias: null },
    ]);
  });
});
