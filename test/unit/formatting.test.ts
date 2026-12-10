import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FORMAT_SETTINGS,
  formatSqlRange,
  formatSqlText,
  formatterLanguage,
  normalizeSettings,
} from '../../src/features/formatting/formatSql';

describe('formatterLanguage', () => {
  it('maps connection dialects and defaults to plain SQL', () => {
    expect(formatterLanguage('postgres')).toBe('postgresql');
    expect(formatterLanguage('mysql')).toBe('mysql');
    expect(formatterLanguage('sqlite')).toBe('sqlite');
    expect(formatterLanguage(undefined)).toBe('sql');
  });
});

describe('normalizeSettings', () => {
  it('accepts valid values', () => {
    expect(normalizeSettings({ keywordCase: 'lower', indent: 4 })).toEqual({ keywordCase: 'lower', indent: 4 });
  });

  it('falls back to defaults for anything unexpected', () => {
    expect(normalizeSettings({ keywordCase: 'shout', indent: 0 })).toEqual(DEFAULT_FORMAT_SETTINGS);
    expect(normalizeSettings({ indent: 2.5 })).toEqual(DEFAULT_FORMAT_SETTINGS);
    expect(normalizeSettings({ indent: 100 })).toEqual(DEFAULT_FORMAT_SETTINGS);
    expect(normalizeSettings({})).toEqual({ keywordCase: 'upper', indent: 2 });
  });
});

describe('formatSqlText', () => {
  it('formats with upper-case keywords and the configured indent', () => {
    const outcome = formatSqlText('select a, b from t where a = 1', 'postgres', { keywordCase: 'upper', indent: 4 });
    expect(outcome).toEqual({ ok: true, text: 'SELECT\n    a,\n    b\nFROM\n    t\nWHERE\n    a = 1' });
  });

  it('can lower-case or preserve keywords', () => {
    const lower = formatSqlText('SELECT a FROM t', undefined, { keywordCase: 'lower', indent: 2 });
    expect(lower.ok && lower.text).toBe('select\n  a\nfrom\n  t');
    const kept = formatSqlText('Select a From t', undefined, { keywordCase: 'preserve', indent: 2 });
    expect(kept.ok && kept.text).toBe('Select\n  a\nFrom\n  t');
  });

  it('keeps :name parameters and PostgreSQL casts intact', () => {
    for (const dialect of ['postgres', 'mysql', 'sqlite', undefined] as const) {
      const outcome = formatSqlText('select x from t where id = :user_id', dialect, DEFAULT_FORMAT_SETTINGS);
      expect(outcome.ok && outcome.text).toContain('id = :user_id');
    }
    const cast = formatSqlText('select a::int, $1 from t', 'postgres', DEFAULT_FORMAT_SETTINGS);
    expect(cast.ok && cast.text).toContain('a::int');
    expect(cast.ok && cast.text).toContain('$1');
  });

  it('keeps MySQL := assignments', () => {
    const outcome = formatSqlText('select @n := @n + 1 from t', 'mysql', DEFAULT_FORMAT_SETTINGS);
    expect(outcome.ok && outcome.text).toContain(':=');
  });

  it('returns an error instead of throwing on SQL it cannot parse', () => {
    const outcome = formatSqlText('select (( from', 'sqlite', DEFAULT_FORMAT_SETTINGS);
    expect(outcome.ok).toBe(false);
    expect(!outcome.ok && outcome.error).toMatch(/parse error/i);
  });

  it('leaves blank text alone', () => {
    expect(formatSqlText('  \n', 'postgres', DEFAULT_FORMAT_SETTINGS)).toEqual({ ok: true, text: '  \n' });
  });
});

describe('formatSqlRange', () => {
  it('keeps surrounding whitespace and indents later lines like the first', () => {
    const outcome = formatSqlRange('select a from t\n', '    ', undefined, DEFAULT_FORMAT_SETTINGS);
    expect(outcome).toEqual({ ok: true, text: 'SELECT\n      a\n    FROM\n      t\n' });
  });

  it('passes parse errors through', () => {
    expect(formatSqlRange(' select (( ', '', 'postgres', DEFAULT_FORMAT_SETTINGS).ok).toBe(false);
  });
});
