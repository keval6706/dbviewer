import { describe, expect, it } from 'vitest';
import type { DiffResult } from '../../src/features/compare/merge';
import type { ComparePlan } from '../../src/features/compare/plan';
import { buildSyncScript, INSERT_BATCH, syncBlockedReason } from '../../src/features/compare/syncScript';
import { splitStatements } from '../../src/sql/splitStatements';

const plan: ComparePlan = {
  keys: [
    { source: 'region', target: 'region', kind: 'text', nullable: false },
    { source: 'id', target: 'id', kind: 'numeric', nullable: false },
  ],
  values: [
    { source: 'name', target: 'name', kind: 'text', targetKind: 'text' },
    { source: 'qty', target: 'qty', kind: 'numeric', targetKind: 'numeric' },
  ],
};

const diff: Pick<DiffResult, 'added' | 'removed' | 'changed' | 'truncated'> = {
  added: [['eu', 3, "O'Brien", '7']],
  removed: [['us', 9, 'old', 1]],
  changed: [{ source: ['eu', 1, 'new', null], target: ['eu', 1, 'old', 5], changed: [0, 1] }],
  truncated: false,
};

const base = {
  dialect: 'postgres' as const,
  target: { schema: 'public', name: 'items' },
  plan,
  diff,
  sourceLabel: 'dev: public.items',
  targetLabel: 'prod: public.items',
  generatedAt: new Date('2026-01-02T03:04:05Z'),
};

describe('buildSyncScript', () => {
  it('writes deletes, then updates, then inserts', () => {
    const script = buildSyncScript(base);
    expect(script).toContain('-- Data Studio sync script, generated 2026-01-02T03:04:05.000Z');
    expect(script).toContain('-- 1 DELETE, 1 UPDATE, 1 INSERT row(s).');
    const del = script.indexOf(`DELETE FROM "public"."items" WHERE "region" = 'us' AND "id" = 9;`);
    const upd = script.indexOf(`UPDATE "public"."items" SET "name" = 'new', "qty" = NULL WHERE "region" = 'eu' AND "id" = 1;`);
    const ins = script.indexOf(`INSERT INTO "public"."items" ("region", "id", "name", "qty") VALUES\n  ('eu', 3, 'O''Brien', 7);`);
    expect(del).toBeGreaterThan(0);
    expect(upd).toBeGreaterThan(del);
    expect(ins).toBeGreaterThan(upd);
    expect(splitStatements(script)).toHaveLength(3);
  });

  it('only sets the changed columns', () => {
    const script = buildSyncScript({
      ...base,
      diff: { ...diff, added: [], removed: [], changed: [{ source: ['eu', 1, 'same', 2], target: ['eu', 1, 'same', 3], changed: [1] }] },
    });
    expect(script).toContain(`UPDATE "public"."items" SET "qty" = 2 WHERE "region" = 'eu' AND "id" = 1;`);
  });

  it('uses the target key values and column names', () => {
    const renamed: ComparePlan = { ...plan, keys: [{ source: 'id', target: 'ID', kind: 'numeric', nullable: false }], values: [] };
    const script = buildSyncScript({
      ...base,
      dialect: 'mysql',
      target: { schema: 'shop', name: 'items' },
      plan: renamed,
      diff: { added: [], changed: [], removed: [['0010']], truncated: false },
    });
    expect(script).toContain('DELETE FROM `shop`.`items` WHERE `ID` = 0010;');
  });

  it('batches inserts', () => {
    const added = Array.from({ length: INSERT_BATCH * 2 + 1 }, (_, i) => ['eu', i, `n${i}`, i]);
    const script = buildSyncScript({ ...base, dialect: 'sqlite', target: { schema: 'main', name: 'items' }, diff: { added, removed: [], changed: [], truncated: false } });
    const statements = splitStatements(script).filter((s) => s.text.includes('INSERT'));
    expect(statements).toHaveLength(3);
    expect(script).toContain('INSERT INTO "items"');
  });

  it('says when there is nothing to do, and warns about partial compares', () => {
    const empty = buildSyncScript({ ...base, diff: { added: [], removed: [], changed: [], truncated: false } });
    expect(empty).toContain('already match');
    expect(splitStatements(empty)).toHaveLength(0);
    expect(buildSyncScript({ ...base, diff: { ...diff, truncated: true } })).toContain('WARNING');
  });

  it('keeps labels with newlines inside comments', () => {
    const script = buildSyncScript({ ...base, targetLabel: 'x\nDROP TABLE y;' });
    expect(script).toContain('-- Makes x DROP TABLE y; (target)');
    expect(splitStatements(script)).toHaveLength(3);
  });
});

describe('syncBlockedReason', () => {
  it('allows only the same dialect', () => {
    expect(syncBlockedReason('postgres', 'postgres')).toBeNull();
    expect(syncBlockedReason('postgres', 'mysql')).toMatch(/viewed but not synced/);
  });
});
