import { describe, expect, it } from 'vitest';
import type { ConnectionConfig } from '../../src/connections/model';
import { connectionsIn, folderNameIssue, listFolders, moveToFolder, renameFolder, withFolder } from '../../src/features/connectionSetup/folders';

const make = (id: string, name: string, folder?: string): ConnectionConfig => ({
  id, name, dialect: 'postgres', host: 'h', port: 5432, user: 'u', database: '', ssl: false, sslVerify: true, filePath: '',
  ssh: null, environment: 'none', readOnly: false, ...(folder ? { folder } : {}),
});

const configs = [make('1', 'b', 'Prod'), make('2', 'a', 'dev'), make('3', 'c'), make('4', 'A2', 'Prod'), make('5', 'z')];

describe('connection folders', () => {
  it('lists folders sorted case-insensitively without duplicates', () => {
    expect(listFolders(configs)).toEqual(['dev', 'Prod']);
  });

  it('lists connections of a folder, or ungrouped ones for ""', () => {
    expect(connectionsIn(configs, 'Prod').map((c) => c.id)).toEqual(['4', '1']);
    expect(connectionsIn(configs, '').map((c) => c.id)).toEqual(['3', '5']);
  });

  it('moves connections without mutating the originals', () => {
    const moved = moveToFolder(configs, ['3', '1'], '  Staging  ');
    expect(moved.map((c) => [c.id, c.folder])).toEqual([['1', 'Staging'], ['3', 'Staging']]);
    expect(configs[0].folder).toBe('Prod');
  });

  it('removes the folder key when moving out of a folder', () => {
    const [moved] = moveToFolder(configs, ['1'], '');
    expect('folder' in moved).toBe(false);
    expect(withFolder(make('x', 'x', 'F'), ' ')).not.toHaveProperty('folder');
  });

  it('skips connections already in the target folder', () => {
    expect(moveToFolder(configs, ['1'], 'Prod')).toEqual([]);
  });

  it('renames (or merges) a folder', () => {
    expect(renameFolder(configs, 'Prod', 'Live').map((c) => [c.id, c.folder])).toEqual([['1', 'Live'], ['4', 'Live']]);
    expect(renameFolder(configs, 'Prod', 'dev')).toHaveLength(2);
    expect(renameFolder(configs, 'Prod', '')).toEqual([]);
    expect(renameFolder(configs, 'Prod', 'Prod')).toEqual([]);
  });

  it('validates folder names', () => {
    expect(folderNameIssue('', false)).toMatch(/Enter/);
    expect(folderNameIssue('', true)).toBeNull();
    expect(folderNameIssue('x'.repeat(61), false)).toMatch(/60/);
    expect(folderNameIssue('ok name', false)).toBeNull();
    expect(folderNameIssue('bad\u0007', false)).toMatch(/control/);
  });
});
