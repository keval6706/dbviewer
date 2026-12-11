import * as vscode from 'vscode';
import {
  addFavorite,
  clearRecent,
  favoritesFor,
  forConnections,
  isFavorite,
  parseFavorites,
  parseRecent,
  recentFor,
  recordRecent,
  removeFavorite,
  type RecentTable,
  type TableShortcut,
} from './model';

const FAVORITES_KEY = 'dataStudio.favoriteTables.v1';
const RECENT_KEY = 'dataStudio.recentTables.v1';

/** What changed, so the tree can refresh only the part that shows it. */
export interface ShortcutChange {
  readonly list: 'favorites' | 'recent';
  /** The one connection affected; undefined when several may be. */
  readonly connectionId?: string;
}

/**
 * A list kept in globalState. Like ConnectionStore it reads its own last write, because
 * globalState can briefly return an older value right after an update.
 */
class StoredList<T extends TableShortcut> implements vscode.Disposable {
  private current: readonly T[] | undefined;

  constructor(
    private readonly state: vscode.Memento,
    private readonly key: string,
    private readonly parse: (raw: unknown) => T[],
    private readonly emitter: vscode.EventEmitter<ShortcutChange>,
    private readonly name: ShortcutChange['list'],
  ) {}

  read(): readonly T[] {
    this.current ??= this.parse(this.state.get<unknown>(this.key, []));
    return this.current;
  }

  async write(next: readonly T[], connectionId?: string): Promise<void> {
    if (next === this.current) return;
    this.current = next;
    await this.state.update(this.key, next);
    this.emitter.fire({ list: this.name, connectionId });
  }

  dispose(): void {
    this.current = undefined;
  }
}

/** Favorite and recently opened tables, per connection. */
export class TableShortcuts implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<ShortcutChange>();
  readonly onDidChange = this.changed.event;
  private readonly favoriteList: StoredList<TableShortcut>;
  private readonly recentList: StoredList<RecentTable>;

  constructor(state: vscode.Memento, private readonly now: () => number = Date.now) {
    this.favoriteList = new StoredList(state, FAVORITES_KEY, parseFavorites, this.changed, 'favorites');
    this.recentList = new StoredList(state, RECENT_KEY, parseRecent, this.changed, 'recent');
  }

  favorites(connectionId: string): TableShortcut[] {
    return favoritesFor(this.favoriteList.read(), connectionId);
  }

  isFavorite(shortcut: TableShortcut): boolean {
    return isFavorite(this.favoriteList.read(), shortcut);
  }

  async addFavorite(shortcut: TableShortcut): Promise<void> {
    await this.favoriteList.write(addFavorite(this.favoriteList.read(), shortcut), shortcut.connectionId);
  }

  async removeFavorite(shortcut: TableShortcut): Promise<void> {
    await this.favoriteList.write(removeFavorite(this.favoriteList.read(), shortcut), shortcut.connectionId);
  }

  recent(connectionId: string): RecentTable[] {
    return recentFor(this.recentList.read(), connectionId);
  }

  async recordOpened(shortcut: TableShortcut): Promise<void> {
    await this.recentList.write(recordRecent(this.recentList.read(), shortcut, this.now()), shortcut.connectionId);
  }

  async clearRecent(connectionId?: string): Promise<void> {
    await this.recentList.write(clearRecent(this.recentList.read(), connectionId), connectionId);
  }

  /** Forgets favorites and recent tables of connections that no longer exist. */
  async prune(connectionIds: ReadonlySet<string>): Promise<void> {
    await this.favoriteList.write(forConnections(this.favoriteList.read(), connectionIds));
    await this.recentList.write(forConnections(this.recentList.read(), connectionIds));
  }

  dispose(): void {
    this.favoriteList.dispose();
    this.recentList.dispose();
    this.changed.dispose();
  }
}
