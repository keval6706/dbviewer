import { randomUUID } from 'node:crypto';
import type { QueryResult } from '../shared/types';

/** The part of vscode.Memento this store needs, so it can be tested without VS Code. */
export interface StateStore {
  get<T>(key: string, defaultValue: T): T;
  update(key: string, value: unknown): Thenable<void> | Promise<void>;
}

export interface HistoryEntry {
  readonly id: string;
  readonly sql: string;
  readonly connectionId: string;
  readonly database?: string;
  /** Epoch milliseconds. */
  readonly at: number;
  readonly durationMs?: number;
  /** Rows returned, for statements that return rows. */
  readonly rows?: number;
  readonly affected?: number;
  readonly error?: string;
}

export interface SavedQuery {
  readonly id: string;
  readonly name: string;
  readonly sql: string;
  readonly connectionId?: string;
  readonly database?: string;
  readonly createdAt: number;
}

export interface HistorySettings {
  readonly enabled: boolean;
  readonly maxEntries: number;
}

const HISTORY_KEY = 'dataStudio.queryHistory.v1';
const SAVED_KEY = 'dataStudio.savedQueries.v1';
const MAX_SQL_LENGTH = 100_000;
const NAME_MAX = 80;

type Listener = () => void;

/** Every statement run from a SQL editor, newest first, kept on this machine only. */
export class QueryHistory {
  private readonly listeners = new Set<Listener>();

  constructor(
    private readonly state: StateStore,
    private readonly settings: () => HistorySettings,
    private readonly now: () => number = Date.now,
  ) {}

  onDidChange(listener: Listener): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  list(): readonly HistoryEntry[] {
    return this.state.get<HistoryEntry[]>(HISTORY_KEY, []);
  }

  async record(input: {
    readonly sql: string;
    readonly connectionId: string;
    readonly database?: string;
    readonly result?: QueryResult;
    readonly error?: string;
  }): Promise<void> {
    const { enabled, maxEntries } = this.settings();
    const sql = input.sql.trim();
    if (!enabled || !sql || sql.length > MAX_SQL_LENGTH) {
      return;
    }
    const result = input.result;
    const entry: HistoryEntry = {
      id: randomUUID(),
      sql,
      connectionId: input.connectionId,
      ...(input.database ? { database: input.database } : {}),
      at: this.now(),
      ...(result ? { durationMs: Math.round(result.durationMs) } : {}),
      ...(result && result.columns.length ? { rows: result.rows.length } : {}),
      ...(result && !result.columns.length && result.affectedRows !== null ? { affected: result.affectedRows } : {}),
      ...(input.error ? { error: input.error.slice(0, 500) } : {}),
    };
    // Running the same SQL again moves it to the top instead of adding a duplicate.
    const rest = this.list().filter((e) => !(e.sql === sql && e.connectionId === entry.connectionId && e.database === entry.database));
    await this.state.update(HISTORY_KEY, [entry, ...rest].slice(0, Math.max(1, maxEntries)));
    this.fire();
  }

  async remove(id: string): Promise<void> {
    await this.state.update(HISTORY_KEY, this.list().filter((e) => e.id !== id));
    this.fire();
  }

  async clear(): Promise<void> {
    await this.state.update(HISTORY_KEY, []);
    this.fire();
  }

  /** Case-insensitive search in the SQL text. */
  search(text: string): readonly HistoryEntry[] {
    const needle = text.trim().toLowerCase();
    return needle ? this.list().filter((e) => e.sql.toLowerCase().includes(needle)) : this.list();
  }

  private fire(): void {
    this.listeners.forEach((l) => l());
  }
}

export function validateQueryName(name: string): string | null {
  const text = name.trim();
  if (!text) return 'Enter a name';
  return text.length > NAME_MAX ? `Use at most ${NAME_MAX} characters` : null;
}

/** Queries the user named and kept, sorted by name. */
export class SavedQueries {
  private readonly listeners = new Set<Listener>();

  constructor(
    private readonly state: StateStore,
    private readonly now: () => number = Date.now,
  ) {}

  onDidChange(listener: Listener): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  list(): readonly SavedQuery[] {
    return [...this.state.get<SavedQuery[]>(SAVED_KEY, [])].sort((a, b) => a.name.localeCompare(b.name));
  }

  async add(input: { name: string; sql: string; connectionId?: string; database?: string }): Promise<SavedQuery> {
    const problem = validateQueryName(input.name);
    if (problem) throw new Error(problem);
    if (!input.sql.trim()) throw new Error('There is no SQL to save.');
    const query: SavedQuery = {
      id: randomUUID(),
      name: input.name.trim(),
      sql: input.sql.trim(),
      ...(input.connectionId ? { connectionId: input.connectionId } : {}),
      ...(input.database ? { database: input.database } : {}),
      createdAt: this.now(),
    };
    await this.state.update(SAVED_KEY, [...this.state.get<SavedQuery[]>(SAVED_KEY, []), query]);
    this.fire();
    return query;
  }

  async rename(id: string, name: string): Promise<void> {
    const problem = validateQueryName(name);
    if (problem) throw new Error(problem);
    await this.state.update(
      SAVED_KEY,
      this.state.get<SavedQuery[]>(SAVED_KEY, []).map((q) => (q.id === id ? { ...q, name: name.trim() } : q)),
    );
    this.fire();
  }

  async remove(id: string): Promise<void> {
    await this.state.update(SAVED_KEY, this.state.get<SavedQuery[]>(SAVED_KEY, []).filter((q) => q.id !== id));
    this.fire();
  }

  private fire(): void {
    this.listeners.forEach((l) => l());
  }
}
