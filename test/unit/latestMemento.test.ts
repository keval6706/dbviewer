import { describe, expect, it } from 'vitest';
import type * as vscode from 'vscode';
import { latestWrites, withLatestState } from '../../src/util/latestMemento';

/** A Memento whose reads lag one write behind, like the stale value VS Code can return. */
type Lagging = vscode.Memento & { setKeysForSync(keys: readonly string[]): void; synced: readonly string[] };

function laggingMemento(): Lagging {
  const visible = new Map<string, unknown>();
  const pending = new Map<string, unknown>();
  const memento = {
    synced: [] as readonly string[],
    keys: () => [...visible.keys()],
    get: (key: string, fallback?: unknown) => (visible.has(key) ? visible.get(key) : fallback),
    update: async (key: string, value: unknown) => {
      if (pending.has(key)) visible.set(key, pending.get(key));
      pending.set(key, value);
    },
    setKeysForSync(keys: readonly string[]) {
      memento.synced = keys;
    },
  };
  return memento as unknown as Lagging;
}

describe('latestWrites', () => {
  it('returns the latest write even when the underlying Memento lags', async () => {
    const raw = laggingMemento();
    const state = latestWrites(raw);
    await state.update('saved', [1]);
    expect(raw.get('saved')).toBeUndefined();
    expect(state.get('saved')).toEqual([1]);
    await state.update('saved', [1, 2]);
    expect(state.get('saved', [])).toEqual([1, 2]);
  });

  it('treats an undefined write as a delete and falls back to the default', async () => {
    const state = latestWrites(laggingMemento());
    await state.update('k', 'v');
    await state.update('k', undefined);
    expect(state.get('k', 'default')).toBe('default');
    expect(state.get('k')).toBeUndefined();
  });

  it('reads keys it never wrote from the underlying Memento and keeps other members working', async () => {
    const raw = laggingMemento();
    await raw.update('old', 1);
    await raw.update('old', 2);
    const state = latestWrites(raw);
    expect(state.get('old')).toBe(1);
    expect(state.get('missing', 'x')).toBe('x');
    state.setKeysForSync(['a']);
    expect(raw.synced).toEqual(['a']);
  });
});

describe('withLatestState', () => {
  it('wraps globalState and workspaceState and passes everything else through', async () => {
    const context = {
      globalState: laggingMemento(),
      workspaceState: laggingMemento(),
      extensionPath: '/ext',
      asAbsolutePath(this: { extensionPath: string }, p: string) {
        return `${this.extensionPath}/${p}`;
      },
    } as unknown as vscode.ExtensionContext;
    const wrapped = withLatestState(context);
    await wrapped.globalState.update('g', 1);
    await wrapped.workspaceState.update('w', 2);
    expect(wrapped.globalState.get('g')).toBe(1);
    expect(wrapped.workspaceState.get('w')).toBe(2);
    expect(wrapped.globalState).toBe(wrapped.globalState);
    expect(wrapped.extensionPath).toBe('/ext');
    expect(wrapped.asAbsolutePath('a')).toBe('/ext/a');
  });
});
