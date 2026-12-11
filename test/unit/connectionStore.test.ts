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
});
