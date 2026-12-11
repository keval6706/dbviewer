import { describe, expect, it } from 'vitest';
import { fitName, suggestIndexName, validateName, validateNewName, validateOptionWord, validateSqlFragment } from '../../src/features/objects/names';
import { checkTypedName, confirmationText, readOnlyRefusal, typeToConfirmPrompt, type ObjectPlan } from '../../src/features/objects/plan';
import { parseObjectTarget, tableOfTarget } from '../../src/features/objects/target';

describe('validateName', () => {
  it('requires a name without padding or NUL', () => {
    expect(validateName('postgres', '')).toMatch(/Enter a name/);
    expect(validateName('postgres', '   ')).toMatch(/Enter a name/);
    expect(validateName('postgres', ' a')).toMatch(/spaces/);
    expect(validateName('sqlite', 'a\0b')).toMatch(/NUL/);
    expect(validateName('postgres', 'Any "name" works')).toBeUndefined();
  });

  it('enforces PostgreSQL 63 bytes and MySQL 64 characters', () => {
    expect(validateName('postgres', 'a'.repeat(63))).toBeUndefined();
    expect(validateName('postgres', 'a'.repeat(64))).toMatch(/63 bytes/);
    expect(validateName('postgres', 'é'.repeat(32))).toMatch(/64/);
    expect(validateName('mysql', 'é'.repeat(64))).toBeUndefined();
    expect(validateName('mysql', 'a'.repeat(65))).toMatch(/64 characters/);
  });

  it('refuses path characters in MySQL database and table names only', () => {
    expect(validateName('mysql', 'a.b', 'table')).toMatch(/cannot contain/);
    expect(validateName('mysql', 'a/b', 'database')).toMatch(/cannot contain/);
    expect(validateName('mysql', 'a.b', 'other')).toBeUndefined();
  });

  it('requires a different name for renames', () => {
    expect(validateNewName('postgres', 'same', 'same')).toMatch(/different/);
    expect(validateNewName('postgres', 'other', 'same')).toBeUndefined();
  });
});

describe('validateSqlFragment', () => {
  it('accepts types and defaults with strings and parentheses', () => {
    expect(validateSqlFragment('postgres', 'numeric(10, 2)', 'type')).toBeUndefined();
    expect(validateSqlFragment('postgres', "'a;b -- c'", 'default')).toBeUndefined();
    expect(validateSqlFragment('postgres', "'it''s'", 'default')).toBeUndefined();
    expect(validateSqlFragment('mysql', "enum('a','b')", 'type')).toBeUndefined();
    expect(validateSqlFragment('mysql', "'a\\'b'", 'default')).toBeUndefined();
  });

  it('refuses separators, comments, unclosed quotes and unbalanced parentheses', () => {
    expect(validateSqlFragment('postgres', 'int; drop table x', 'type')).toMatch(/";"/);
    expect(validateSqlFragment('postgres', 'now() /* x */', 'default')).toMatch(/comments/);
    expect(validateSqlFragment('mysql', '1 # x', 'default')).toMatch(/comments/);
    expect(validateSqlFragment('postgres', "'open", 'default')).toMatch(/unclosed/);
    expect(validateSqlFragment('postgres', 'f(1', 'default')).toMatch(/unmatched "\("/);
    expect(validateSqlFragment('postgres', '1)', 'default')).toMatch(/unmatched "\)"/);
    expect(validateSqlFragment('postgres', ' ', 'type')).toMatch(/Enter the type/);
  });
});

describe('option words and generated names', () => {
  it('validates option words', () => {
    expect(validateOptionWord('utf8mb4_0900_ai_ci')).toBeUndefined();
    expect(validateOptionWord("UTF8'")).toBeDefined();
  });

  it('suggests index names within the limit', () => {
    expect(suggestIndexName('postgres', 'users', ['email'], true)).toBe('users_email_key');
    expect(suggestIndexName('mysql', 'order items', ['a-b', 'c'], false)).toBe('order_items_a_b_c_idx');
    const long = suggestIndexName('postgres', 't'.repeat(80), ['c'], false);
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(63);
    expect(long.endsWith('_idx')).toBe(true);
    expect([...fitName('mysql', 'x'.repeat(100))]).toHaveLength(64);
  });
});

describe('confirmation text', () => {
  const plan: ObjectPlan = {
    title: 'Drop table public.users',
    action: 'Drop',
    statements: ['DROP TABLE "public"."users"'],
    destructive: true,
    confirmName: 'users',
    notes: ['The table and all its rows are deleted.'],
    success: 'Dropped.',
  };

  it('shows the SQL and the connection', () => {
    const text = confirmationText({ name: 'Local', environment: 'none' }, plan);
    expect(text.message).toBe('Drop table public.users?');
    expect(text.detail).toContain('Connection: "Local"');
    expect(text.detail).toContain('DROP TABLE "public"."users";');
    expect(text.detail).toContain('cannot be undone');
  });

  it('says PRODUCTION prominently', () => {
    const text = confirmationText({ name: 'Live', environment: 'production' }, plan);
    expect(text.message).toMatch(/^⚠ PRODUCTION/);
    expect(text.detail).toContain('PRODUCTION connection "Live"');
    expect(typeToConfirmPrompt({ name: 'Live', environment: 'production' }, plan)).toBe('PRODUCTION (Live): type "users" to confirm: drop table public.users.');
  });

  it('requires the exact name', () => {
    expect(checkTypedName('users', 'users')).toBeUndefined();
    expect(checkTypedName('users', 'Users')).toMatch(/exactly/);
    expect(readOnlyRefusal({ name: 'RO' }, 'drop a table')).toMatch(/read-only connection/);
  });
});

describe('parseObjectTarget', () => {
  const scope = { connectionId: 'c1', database: 'db' };

  it('reads connection, database, schema and table nodes', () => {
    expect(parseObjectTarget({ type: 'connection', config: { id: 'c1' } })).toEqual({ kind: 'connection', scope: { connectionId: 'c1' } });
    expect(parseObjectTarget({ type: 'database', scope, name: 'db', isDefault: true })).toEqual({ kind: 'database', scope, name: 'db' });
    expect(parseObjectTarget({ type: 'schema', scope, schema: 'public' })).toEqual({ kind: 'schema', scope, schema: 'public' });
    expect(parseObjectTarget({ type: 'table', scope, table: { schema: 's', name: 't' }, kind: 'materializedView' })).toEqual({
      kind: 'relation',
      scope,
      table: { schema: 's', name: 't' },
      relation: 'materializedView',
    });
  });

  it('reads column and object leaves', () => {
    const column = parseObjectTarget({ type: 'leaf', object: { kind: 'column', scope, schema: 's', name: 'c', table: 't' } });
    expect(column).toEqual({ kind: 'column', scope, table: { schema: 's', name: 't' }, name: 'c' });
    const routine = parseObjectTarget({ type: 'leaf', object: { kind: 'routine', scope, schema: 's', name: 'f', signature: '(a int)', routineKind: 'function' } });
    expect(routine).toEqual({ kind: 'leaf', scope, object: { kind: 'routine', schema: 's', name: 'f', signature: '(a int)', routineKind: 'function' } });
    const index = parseObjectTarget({ type: 'leaf', object: { kind: 'index', scope, schema: 's', name: 'i', table: 't' } });
    expect(index && tableOfTarget(index)).toEqual({ schema: 's', name: 't' });
  });

  it('rejects anything else', () => {
    expect(parseObjectTarget(undefined)).toBeUndefined();
    expect(parseObjectTarget({ type: 'folder' })).toBeUndefined();
    expect(parseObjectTarget({ type: 'leaf', object: { kind: 'index', scope, schema: 's', name: 'i' } })).toBeUndefined();
    expect(parseObjectTarget({ type: 'leaf', object: { kind: 'other', scope, schema: 's', name: 'x' } })).toBeUndefined();
    expect(parseObjectTarget({ type: 'table', scope: {}, table: { schema: 's', name: 't' } })).toBeUndefined();
  });
});
