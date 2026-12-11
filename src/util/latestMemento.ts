import type * as vscode from 'vscode';

/**
 * A Memento that returns this window's latest write for a key.
 *
 * Right after `update`, VS Code's globalState/workspaceState can briefly hand back the previous
 * value (seen on Linux), so code that writes and then reads (save a query, then list) would see
 * stale data. Writes still go to the real Memento; only reads of keys written here are served
 * from memory.
 */
export function latestWrites<T extends vscode.Memento>(memento: T): T {
  const written = new Map<string, unknown>();
  const target = memento;
  // Proxy an empty object: VS Code may define Memento members as read-only properties, which a
  // proxy over the Memento itself could not replace.
  return new Proxy({} as T, {
    get(_empty, property) {
      if (property === 'get') {
        return (key: string, defaultValue?: unknown) => {
          if (!written.has(key)) {
            return defaultValue === undefined ? target.get(key) : target.get(key, defaultValue);
          }
          const value = written.get(key);
          return value === undefined ? defaultValue : value;
        };
      }
      if (property === 'update') {
        return (key: string, value: unknown) => {
          written.set(key, value);
          return target.update(key, value);
        };
      }
      const member = Reflect.get(target, property, target) as unknown;
      return typeof member === 'function' ? (member as (...args: unknown[]) => unknown).bind(target) : member;
    },
    has(_empty, property) {
      return Reflect.has(target, property);
    },
  });
}

/**
 * The extension context with globalState and workspaceState that return their latest writes.
 * The proxy wraps an empty object, not the context itself: VS Code makes `globalState` a
 * read-only, non-configurable property, which a proxy over the context may not replace.
 */
export function withLatestState(context: vscode.ExtensionContext): vscode.ExtensionContext {
  const globalState = latestWrites(context.globalState);
  const workspaceState = latestWrites(context.workspaceState);
  return new Proxy({} as vscode.ExtensionContext, {
    get(_target, property) {
      if (property === 'globalState') return globalState;
      if (property === 'workspaceState') return workspaceState;
      const member = Reflect.get(context, property, context) as unknown;
      return typeof member === 'function' ? (member as (...args: unknown[]) => unknown).bind(context) : member;
    },
    has(_target, property) {
      return Reflect.has(context, property);
    },
  });
}
