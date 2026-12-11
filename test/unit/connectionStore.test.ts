import { describe, expect, it } from 'vitest';
import type * as vscode from 'vscode';
import { ConnectionStore } from '../../src/connections/store';
import type { ConnectionConfig } from '../../src/connections/model';

/** A globalState whose reads lag one write behind, like the stale value VS Code can return. */
function laggingMemento(): vscode.Memento {
  let visible: unknown;
  let pending: unknown;
  return {
    keys: () => [],
    get: <T>(_key: string, fallback?: T) => (visible ?? fallback) as T,
    update: async (_key: string, value: unknown) => {
      visible = pending;
      pending = value;
    },
  } as unknown as vscode.Memento;
}

function memorySecrets(): vscode.SecretStorage {
  const values = new Map<string, string>();
  return {
    get: async (key: string) => values.get(key),
    store: async (key: string, value: string) => void values.set(key, value),
    delete: async (key: string) => void values.delete(key),
  } as unknown as vscode.SecretStorage;
}

const sqlite = (id: string): ConnectionConfig => ({
  id,
  name: `Conn ${id}`,
  dialect: 'sqlite',
  host: '',
  port: 0,
  user: '',
  database: '',
  ssl: false,
  sslVerify: true,
  filePath: `/tmp/${id}.db`,
  ssh: null,
  environment: 'none',
  readOnly: false,
});

describe('ConnectionStore', () => {
  it('sees its own writes even when globalState returns an older value', async () => {
    const store = new ConnectionStore(laggingMemento(), memorySecrets());
    await store.save(sqlite('a'), { password: '', sshSecret: '' });
    expect(store.get('a')?.name).toBe('Conn a');

    await store.save(sqlite('b'), { password: '', sshSecret: '' });
    expect(store.list().map((c) => c.id)).toEqual(['a', 'b']);

    await store.remove('a');
    expect(store.get('a')).toBeUndefined();
    expect(store.list().map((c) => c.id)).toEqual(['b']);
  });

  it('reads existing connections from globalState before its first write', () => {
    const state = {
      keys: () => [],
      get: <T>() => [sqlite('x')] as unknown as T,
      update: async () => undefined,
    } as unknown as vscode.Memento;
    const store = new ConnectionStore(state, memorySecrets());
    expect(store.get('x')?.id).toBe('x');
  });

  it('keeps unsaved connections in memory only, until they are saved', async () => {
    const written: unknown[] = [];
    const state = {
      keys: () => [],
      get: <T>(_key: string, fallback?: T) => (written.at(-1) ?? fallback) as T,
      update: async (_key: string, value: unknown) => void written.push(value),
    } as unknown as vscode.Memento;
    const store = new ConnectionStore(state, memorySecrets());
    await store.save(sqlite('saved'), { password: '', sshSecret: '' });
    store.addUnsaved(sqlite('temp'));
    expect(store.list().map((c) => c.id)).toEqual(['saved', 'temp']);
    expect(store.isUnsaved('temp')).toBe(true);

    await store.updateConfigs([{ ...sqlite('temp'), folder: 'Opened files' }, { ...sqlite('saved'), name: 'Renamed' }]);
    expect(store.get('temp')?.folder).toBe('Opened files');
    await store.save(sqlite('other'), { password: '', sshSecret: '' });
    expect((written.at(-1) as { id: string }[]).map((c) => c.id)).toEqual(['saved', 'other']);

    await store.save(store.get('temp')!, { password: '', sshSecret: '' });
    expect(store.isUnsaved('temp')).toBe(false);
    expect((written.at(-1) as { id: string }[]).map((c) => c.id)).toEqual(['saved', 'other', 'temp']);

    store.addUnsaved(sqlite('gone'));
    await store.remove('gone');
    expect(store.get('gone')).toBeUndefined();
    expect(() => store.addUnsaved({ ...sqlite('bad'), filePath: '' })).toThrow(/Database file is required/);
  });
});
