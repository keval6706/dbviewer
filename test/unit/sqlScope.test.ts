import { describe, expect, it } from 'vitest';
import { ownRefs, parseScope, visibleRefs } from '../../src/completion/sqlScope';
import type { Dialect } from '../../src/shared/types';

const refs = (sql: string, dialect: Dialect = 'postgres') =>
  parseScope(sql, dialect).refs.map((r) => ({ schema: r.schema, table: r.table, alias: r.alias, kind: r.kind }));

describe('parseScope table references', () => {
  it('finds tables with optional AS aliases and schemas', () => {
    expect(refs('select * from public.users u join orders as o on o.user_id = u.id left join items')).toEqual([
      { schema: 'public', table: 'users', alias: 'u', kind: 'table' },
      { schema: null, table: 'orders', alias: 'o', kind: 'table' },
      { schema: null, table: 'items', alias: null, kind: 'table' },
    ]);
  });

  it('handles comma joins and stops at clause keywords', () => {
    expect(refs('select * from a x, b y where x.id = y.id order by 1')).toEqual([
      { schema: null, table: 'a', alias: 'x', kind: 'table' },
      { schema: null, table: 'b', alias: 'y', kind: 'table' },
    ]);
    expect(refs('select a, b from t where c in (1, 2), d')).toHaveLength(1);
  });

  it('reads quoted names per dialect', () => {
    expect(refs('select * from "My Schema"."Order Items" "oi"')).toEqual([
      { schema: 'My Schema', table: 'Order Items', alias: 'oi', kind: 'table' },
    ]);
    expect(refs('select * from `shop`.`order` as `o`', 'mysql')).toEqual([{ schema: 'shop', table: 'order', alias: 'o', kind: 'table' }]);
    expect(refs('select * from [my table] t', 'sqlite')).toEqual([{ schema: null, table: 'my table', alias: 't', kind: 'table' }]);
  });

  it('keeps the raw spelling of names for re-use in SQL', () => {
    const [ref] = parseScope('select * from Orders AS O', 'postgres').refs;
    expect(ref).toMatchObject({ table: 'Orders', tableRaw: 'Orders', alias: 'O', aliasRaw: 'O' });
  });

  it('does not take keywords as aliases', () => {
    expect(refs('select * from users where id = 1').map((r) => r.alias)).toEqual([null]);
    expect(refs('select * from a natural join b').map((r) => r.alias)).toEqual([null, null]);
    expect(refs('select * from a inner join b using (id)').map((r) => r.alias)).toEqual([null, null]);
    expect(refs('select * from a cross join b group by 1').map((r) => r.alias)).toEqual([null, null]);
  });

  it('ignores names in comments and strings', () => {
    expect(refs("select 'from fake' from /* join other */ real -- join x\n r")).toEqual([
      { schema: null, table: 'real', alias: 'r', kind: 'table' },
    ]);
  });

  it('treats subqueries in FROM as derived tables and scopes their contents', () => {
    const scope = parseScope('select * from (select id from inner_t i) as d join outer_t o on o.id = d.id', 'postgres');
    expect(scope.refs.map((r) => [r.table, r.alias, r.kind])).toEqual([
      ['inner_t', 'i', 'table'],
      ['', 'd', 'derived'],
      ['outer_t', 'o', 'table'],
    ]);
    const top = ownRefs(scope, 8).map((r) => r.alias);
    expect(top).toEqual(['d', 'o']);
    const inner = ownRefs(scope, 22).map((r) => r.alias);
    expect(inner).toEqual(['i']);
  });

  it('sees outer tables from a correlated subquery', () => {
    const sql = 'select * from a where exists (select 1 from b where b.x = a.x)';
    const scope = parseScope(sql, 'postgres');
    const caret = sql.indexOf('b.x');
    expect(visibleRefs(scope, caret).map((r) => r.table)).toEqual(['b', 'a']);
    expect(ownRefs(scope, caret).map((r) => r.table)).toEqual(['b']);
  });

  it('recognises CTE names', () => {
    const sql = 'with recent (id) as (select id from orders), big as materialized (select 1) select * from recent r join big join customers c on true';
    const scope = parseScope(sql, 'postgres');
    expect(scope.ctes).toEqual(['recent', 'big']);
    expect(ownRefs(scope, sql.length).map((r) => [r.table, r.kind])).toEqual([
      ['recent', 'cte'],
      ['big', 'cte'],
      ['customers', 'table'],
    ]);
  });

  it('skips table functions and LATERAL / ONLY', () => {
    expect(refs('select * from generate_series(1, 3) g, only parent p')).toEqual([
      { schema: null, table: '', alias: 'g', kind: 'derived' },
      { schema: null, table: 'parent', alias: 'p', kind: 'table' },
    ]);
  });

  it('finds UPDATE, INSERT INTO and DELETE FROM targets', () => {
    expect(refs('update users u set name = 1').map((r) => [r.table, r.alias])).toEqual([['users', 'u']]);
    expect(refs('insert into logs (a) values (1)').map((r) => [r.table, r.alias])).toEqual([['logs', null]]);
    expect(refs('delete from logs where id = 1').map((r) => [r.table, r.alias])).toEqual([['logs', null]]);
  });

  it('records how each table was introduced', () => {
    const scope = parseScope('select * from a, b join c on true', 'postgres');
    expect(scope.refs.map((r) => r.via)).toEqual(['from', 'comma', 'join']);
  });

  it('copes with an unfinished statement', () => {
    expect(refs('select * from a join ')).toEqual([{ schema: null, table: 'a', alias: null, kind: 'table' }]);
    expect(refs('select * from (select')).toEqual([]);
  });

  it('ignores FROM and UPDATE that do not name tables', () => {
    expect(refs('select * from a where x is not distinct from y').map((r) => r.table)).toEqual(['a']);
    expect(refs('select extract(year from created) from a').map((r) => r.table)).toEqual(['a']);
    expect(refs('select * from a for update of a nowait').map((r) => r.table)).toEqual(['a']);
    expect(refs('insert into t (id) values (1) on conflict (id) do update set id = 2').map((r) => r.table)).toEqual(['t']);
    expect(refs('insert into t values (1) on duplicate key update id = 2', 'mysql').map((r) => r.table)).toEqual(['t']);
  });

  it('reads INSERT … SELECT sources and MySQL comments', () => {
    expect(parseScope('insert into archive select * from orders o # from fake\nwhere 1', 'mysql').refs.map((r) => [r.table, r.via])).toEqual([
      ['archive', 'into'],
      ['orders', 'from'],
    ]);
  });
});
