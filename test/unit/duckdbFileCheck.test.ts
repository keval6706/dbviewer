import { describe, expect, it } from 'vitest';
import { DuckDbError } from '../../src/adapters/duckdb/errors';
import { EngineLoadError } from '../../src/duckdb/engine';
import { EngineDeclinedError } from '../../src/duckdb/install/errors';
import type { EngineRelease } from '../../src/duckdb/install/release';
import { engineOffer, installNotice } from '../../src/features/duckdbFiles/engineOffer';
import { describeDuckDbFileError } from '../../src/features/duckdbFiles/errors';
import { checkFile, otherEditorFor, problemMessage, type FileEnds } from '../../src/features/duckdbFiles/fileCheck';
import { classifyFile, notDatabaseMessage } from '../../src/features/sqliteFiles/fileCheck';

const bytes = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, 'latin1'));
const ends = (content: string): FileEnds => {
  const all = bytes(content);
  return { head: all.subarray(0, 16), tail: all.subarray(-8), size: all.length };
};
const parquet = (footer: string, footerLength = footer.length): string => `PAR1data${footer}${String.fromCharCode(footerLength, 0, 0, 0)}PAR1`;

describe('checking a Parquet file by its ends', () => {
  it('accepts a footer that fits in the file', () => {
    expect(checkFile(true, ends(parquet('footer')))).toEqual({ kind: 'parquet' });
  });

  it.each([
    ['empty', ''],
    ['notParquet', 'id,name\n1,Ann\n'],
    ['notParquet', 'x'],
    ['cutOff', 'PAR1data without an end'],
    ['cutOff', 'PAR1'],
    ['damaged', parquet('footer', 200)],
    ['damaged', parquet('', 0)],
    ['encrypted', `PAREdata${'f'.repeat(9)}\u0009\0\0\0PARE`],
  ] as const)('reports %s', (problem, content) => {
    expect(checkFile(true, ends(content))).toEqual({ kind: 'problem', problem });
    expect(problemMessage(problem)).toMatch(/^Th.+\.$/);
  });
});

describe('checking a database by its header', () => {
  const duckdb = '\x01\x02\x03\x04\x05\x06\x07\x08DUCK\x40\0\0\0';

  it('tells DuckDB and SQLite apart, from either editor', () => {
    expect(checkFile(false, ends(duckdb))).toEqual({ kind: 'database' });
    expect(checkFile(false, ends('SQLite format 3\0...'))).toEqual({ kind: 'problem', problem: 'sqlite' });
    expect(checkFile(false, ends('DUCK is not at its place'))).toEqual({ kind: 'problem', problem: 'notDuckDb' });
    expect([otherEditorFor('sqlite'), otherEditorFor('notDuckDb')]).toEqual(['sqlite', undefined]);
    expect(classifyFile(bytes(duckdb), 4096)).toBe('duckdb');
    expect(notDatabaseMessage('duckdb')).toBe('This file is a DuckDB database, not a SQLite database.');
  });
});

describe('describeDuckDbFileError', () => {
  it.each([
    [new DuckDbError("Could not open /a.parquet: File '/a.parquet' is encrypted, but 'encryption_config' was not set"), /Parquet file is encrypted/],
    [new DuckDbError('Cannot open encrypted database "/a.duckdb" without a key'), /DuckDB database is encrypted/],
    [new DuckDbError('/a.duckdb is locked: another program or VS Code window has it open (process 3).'), /open in another program/],
    [new DuckDbError('Could not open /a.parquet: Invalid Error: TProtocolException: Invalid data'), /looks damaged/],
    [new DuckDbError('/a.duckdb is already open read-only through another connection in this window.'), /already open in this window/],
    [Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }), /permission/],
    [new Error('DuckDB is not available for this system (freebsd-x64).'), /does not run on this system/],
    [new Error('something else'), /^The file could not be opened\.$/],
  ])('explains %s', (error, message) => {
    expect(describeDuckDbFileError(error)).toEqual({ message: expect.stringMatching(message), detail: error.message });
  });
});

describe('the offer to download DuckDB', () => {
  const release: EngineRelease = {
    version: '2.0.1-r.1', platform: 'darwin-arm64', url: 'https://registry.npmjs.org/x.tgz', integrity: 'sha512-x', size: 19_779_503, unpackedSize: 66_000_883,
    requiredFiles: [], optionalFiles: [],
  };

  it('names the size and the source', () => {
    expect(engineOffer(undefined, release)).toEqual({ version: '2.0.1', downloadSize: '20 MB', diskSize: '66 MB', source: 'registry.npmjs.org' });
    expect(engineOffer(new EngineLoadError(new Error('wrong architecture')), release).loadError).toBe('wrong architecture');
  });

  it('stays friendly after a refusal and explains a failure', () => {
    expect(installNotice(new EngineDeclinedError())).toBe('DuckDB was not installed. You can try again at any time.');
    expect(installNotice(new Error('DuckDB could not be downloaded'))).toBe('DuckDB could not be downloaded');
  });
});
