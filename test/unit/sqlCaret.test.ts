import { describe, expect, it } from 'vitest';
import { afterJoinKeyword, joinOnAt, starAt } from '../../src/completion/sqlCaret';
import { parseScope } from '../../src/completion/sqlScope';
import type { Dialect } from '../../src/shared/types';

/** Parses `sql` with one `|` marking the caret (cut out at its position); without a marker, offset is -1. */
function at(marked: string, dialect: Dialect = 'postgres') {
  const offset = marked.indexOf('|');
  const sql = offset < 0 ? marked : marked.slice(0, offset) + marked.slice(offset + 1);
  return { scope: parseScope(sql, dialect), offset, sql };
}

describe('starAt', () => {
  it('finds a * right before the caret in a select list', () => {
    const { scope, offset } = at('SELECT *| FROM orders o');
    const star = starAt(scope, offset, 'after');
    expect(star).toMatchObject({ start: 7, end: 8, qualifier: null });
    expect(star?.refs.map((r) => r.alias)).toEqual(['o']);
  });

  it('finds t.* and its table', () => {
    const { scope, offset } = at('select o.*|, c.name from orders o join customers c on true');
    const star = starAt(scope, offset, 'after');
    expect(star).toMatchObject({ start: 7, end: 10, qualifier: 'o' });
  });

  it('accepts * after DISTINCT and after a comma', () => {
    expect(starAt(at('select distinct *| from t').scope, 17, 'after')).not.toBeNull();
    expect(starAt(at('select a, *| from t').scope, 11, 'after')).not.toBeNull();
  });

  it('rejects multiplication, count(*) and other places', () => {
    expect(starAt(at('select a *| 2 from t').scope, 10, 'after')).toBeNull();
    expect(starAt(at('select count(*|) from t').scope, 14, 'after')).toBeNull();
    expect(starAt(at('select a from t where b = 1 and c *| 2').scope, 34, 'after')).toBeNull();
    expect(starAt(at('select a from t group by a, *|').scope, 29, 'after')).toBeNull();
  });

  it('works inside a subquery with that subquery tables', () => {
    const { scope, offset } = at('select x.id from (select *| from items i) x');
    const star = starAt(scope, offset, 'after');
    expect(star?.refs.map((r) => r.table)).toEqual(['items']);
  });

  it('touching mode finds the star when the caret is on either side', () => {
    const { scope } = at('select * from t');
    expect(starAt(scope, 7, 'touching')).not.toBeNull();
    expect(starAt(scope, 8, 'touching')).not.toBeNull();
    expect(starAt(scope, 8, 'after')).not.toBeNull();
    expect(starAt(scope, 7, 'after')).toBeNull();
    expect(starAt(scope, 3, 'touching')).toBeNull();
  });
});

describe('joinOnAt', () => {
  it('finds the joined table and the others after ON', () => {
    const { scope, offset } = at('select * from orders o join customers c on |');
    const ctx = joinOnAt(scope, offset);
    expect(ctx?.joined).toMatchObject({ table: 'customers', alias: 'c' });
    expect(ctx?.others.map((r) => r.table)).toEqual(['orders']);
  });

  it('allows a partly typed word after ON', () => {
    const { scope, offset } = at('select * from orders o join customers on cu|');
    expect(joinOnAt(scope, offset)?.joined.table).toBe('customers');
  });

  it('is null elsewhere', () => {
    expect(joinOnAt(at('select * from orders o where |').scope, 29)).toBeNull();
    expect(joinOnAt(at('select * from a join b on a.x = |').scope, 32)).toBeNull();
  });
});

describe('afterJoinKeyword', () => {
  it('lists the tables already in the query after JOIN', () => {
    const { scope, offset } = at('select * from orders o left join |');
    expect(afterJoinKeyword(scope, offset)?.map((r) => r.table)).toEqual(['orders']);
    const typed = at('select * from orders o join cus|');
    expect(afterJoinKeyword(typed.scope, typed.offset)?.map((r) => r.table)).toEqual(['orders']);
  });

  it('is null when not right after JOIN', () => {
    expect(afterJoinKeyword(at('select * from |').scope, 14)).toBeNull();
    expect(afterJoinKeyword(at('select * from a join b |').scope, 23)).toBeNull();
  });
});
