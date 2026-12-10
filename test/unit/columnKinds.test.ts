import { describe, expect, it } from 'vitest';
import type { ColumnInfo } from '../../src/shared/types';
import { editorKind, splitTimestamp, validateValue } from '../../webview-ui/columnKinds';

const col = (dataType: string, extra: Partial<ColumnInfo> = {}): ColumnInfo => ({
  name: 'c', dataType, nullable: true, isPrimaryKey: false, defaultValue: null, ...extra,
});

describe('editorKind', () => {
  it.each([
    ['integer', 'integer'], ['bigint', 'integer'], ['int(11) unsigned', 'integer'], ['numeric(10,2)', 'decimal'],
    ['double precision', 'decimal'], ['boolean', 'boolean'], ['tinyint(1)', 'boolean'], ['date', 'date'],
    ['timestamp with time zone', 'datetime'], ['datetime(3)', 'datetime'], ['time without time zone', 'time'],
    ['jsonb', 'json'], ['uuid', 'uuid'], ['text', 'text'], ['character varying(50)', 'string'], ['bytea', 'binary'],
  ])('%s -> %s', (type, kind) => {
    expect(editorKind(col(type))).toBe(kind);
  });

  it('uses selects for enums and sets', () => {
    expect(editorKind(col('order_status', { enumValues: ['a'] }))).toBe('enum');
    expect(editorKind(col("set('a','b')", { enumValues: ['a', 'b'], multiValue: true }))).toBe('set');
  });
});

describe('validateValue', () => {
  it('checks values by column type', () => {
    expect(validateValue(col('integer'), '12')).toBeNull();
    expect(validateValue(col('integer'), '1.5')).toMatch(/whole number/);
    expect(validateValue(col('numeric'), '-1.5e3')).toBeNull();
    expect(validateValue(col('uuid'), 'nope')).toMatch(/UUID/);
    expect(validateValue(col('jsonb'), '{"a":')).toMatch(/Invalid JSON/);
    expect(validateValue(col('date'), '2026-12-10')).toBeNull();
    expect(validateValue(col('timestamp with time zone'), '2026-12-10 10:00:00+05:30')).toBeNull();
    expect(validateValue(col('s', { enumValues: ['a', 'b'] }), 'c')).toMatch(/allowed/);
    expect(validateValue(col('text', { nullable: false }), null)).toMatch(/cannot be NULL/);
  });
});

describe('splitTimestamp', () => {
  it('keeps the fraction and zone a picker cannot show', () => {
    expect(splitTimestamp('2026-11-02 10:01:00.123456+05:30')).toEqual({ base: '2026-11-02 10:01:00', fraction: '.123456', zone: '+05:30' });
    expect(splitTimestamp('2026-11-02 10:01')).toEqual({ base: '2026-11-02 10:01:00', fraction: '', zone: '' });
  });
});

describe('JSON cells', () => {
  it('recognises JSON objects and arrays only', async () => {
    const { isJsonText } = await import('../../webview-ui/jsonText');
    expect(isJsonText('{"a":1}')).toBe(true);
    expect(isJsonText(' [1,2]')).toBe(true);
    expect(isJsonText('{nope')).toBe(false);
    expect(isJsonText('"text"')).toBe(false);
    expect(isJsonText(12)).toBe(false);
  });

  it('tokenizes JSON for coloring without losing characters', async () => {
    const { tokenizeJson } = await import('../../webview-ui/jsonText');
    const text = '{"plan": "pro", "seats": 3, "trial": false, "owner": null, "tags": ["a"]}';
    const tokens = tokenizeJson(text);
    expect(tokens.map((t) => t.text).join('')).toBe(text);
    expect(tokens.find((t) => t.text === '"plan"')?.kind).toBe('key');
    expect(tokens.find((t) => t.text === '"pro"')?.kind).toBe('string');
    expect(tokens.find((t) => t.text === '3')?.kind).toBe('number');
    expect(tokens.find((t) => t.text === 'false')?.kind).toBe('boolean');
    expect(tokens.find((t) => t.text === 'null')?.kind).toBe('null');
  });
});
