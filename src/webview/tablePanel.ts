import * as vscode from 'vscode';
import type { DatabaseAdapter, TableKind } from '../adapters/types';
import { isBinaryType, isComparableType } from '../adapters/values';
import type { ConnectionManager } from '../connections/manager';
import { exportResult } from '../export/exporter';
import { RelationshipService } from '../features/relationships/service';
import { isEmptyLayout, sanitizeColumnLayout, withColumnLayout, type ColumnLayout } from '../shared/columnLayout';
import {
  EMPTY_TABLE_QUERY,
  type ColumnFilter,
  type ExportFormat,
  type ForeignKeyLink,
  type SavedFilter,
  type SortState,
  type TablePage,
  type TableQuery,
  type WebviewMessage,
} from '../shared/protocol';
import type { ColumnInfo, TableRef } from '../shared/types';
import { buildCount, buildEditStatements, buildSelectPage, qualifiedName, renderForPreview } from '../sql/dialect';
import { buildFilterWhere, validateTableQuery } from '../sql/filters';
import { validateEdits } from '../sql/validateEdits';
import { queryTimeoutMs } from '../query/runner';
import { errorMessage } from '../util/errors';
import { log } from '../util/log';
import { bindPanel, renderHtml, webviewOptions } from './html';

export interface TableTarget {
  readonly connectionId: string;
  /** PostgreSQL database; undefined means the connection's default. */
  readonly database?: string;
  readonly table: TableRef;
  readonly kind: TableKind;
  /** Filters to open with, e.g. when following a foreign key. */
  readonly query?: TableQuery;
}

const SAVED_FILTERS_KEY = 'dataStudio.savedFilters.v1';
const MAX_SAVED_FILTERS = 50;
const COLUMN_LAYOUTS_KEY = 'dataStudio.columnLayouts.v1';

const READ_ONLY_KINDS: Readonly<Record<Exclude<TableKind, 'table'>, string>> = {
  view: 'Views are read-only.',
  materializedView: 'Materialized views are read-only; refresh them with REFRESH MATERIALIZED VIEW.',
  foreignTable: 'Foreign tables are read-only here.',
};

function readOnlyReason(target: TableTarget, columns: readonly ColumnInfo[], readOnlyConnection: boolean): string | null {
  if (readOnlyConnection) {
    return 'This connection is read-only.';
  }
  if (target.kind !== 'table') {
    return READ_ONLY_KINDS[target.kind];
  }
  const keys = columns.filter((c) => c.isPrimaryKey);
  if (keys.length === 0) {
    return 'This table has no primary key, so rows cannot be edited safely.';
  }
  if (keys.some((c) => isBinaryType(c.dataType))) {
    return 'Tables keyed by binary columns cannot be edited here.';
  }
  return null;
}

function tableKey(target: TableTarget): string {
  return `${target.connectionId}|${target.database ?? ''}|${target.table.schema}|${target.table.name}`;
}

function pageSize(): number {
  return vscode.workspace.getConfiguration('dataStudio').get<number>('pageSize', 200);
}

const COUNT_TIMEOUT_MS = 5_000;

function maxRows(): number {
  return vscode.workspace.getConfiguration('dataStudio').get<number>('maxQueryRows', 10_000);
}

/** One editor tab showing a table: paging, sorting, inline edits and export. */
export class TablePanel {
  private static readonly open = new Map<string, TablePanel>();
  private columns: ColumnInfo[] = [];
  private offset = 0;
  /** Increments per load so a slow, older response never overwrites a newer one. */
  private loadSequence = 0;
  private sort: SortState | null = null;
  private query: TableQuery;
  private foreignKeys: ForeignKeyLink[] | undefined;
  private readonly post: ReturnType<typeof bindPanel>['post'];
  private readonly relationships: RelationshipService;

  static show(extensionUri: vscode.Uri, manager: ConnectionManager, state: vscode.Memento, target: TableTarget): void {
    const key = tableKey(target);
    const existing = TablePanel.open.get(key);
    if (existing) {
      existing.panel.reveal();
      if (target.query) {
        // Let the webview load it: it refuses while the user has unsaved edits in the grid.
        existing.post({ type: 'applyQuery', query: target.query });
      }
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'dataStudio.table',
      target.database ? `${target.table.name} (${target.database})` : target.table.name,
      vscode.ViewColumn.Active,
      webviewOptions(extensionUri),
    );
    panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'database.svg');
    const instance = new TablePanel(panel, extensionUri, manager, state, target);
    TablePanel.open.set(key, instance);
    panel.onDidDispose(() => TablePanel.open.delete(key));
  }

  /** Closes the open table tabs whose target matches, e.g. after the table was dropped or renamed. */
  static closeWhere(matches: (target: TableTarget) => boolean): number {
    const doomed = [...TablePanel.open.values()].filter((instance) => matches(instance.target));
    doomed.forEach((instance) => instance.panel.dispose());
    return doomed.length;
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly extensionUri: vscode.Uri,
    private readonly manager: ConnectionManager,
    private readonly state: vscode.Memento,
    private readonly target: TableTarget,
  ) {
    this.query = target.query ?? EMPTY_TABLE_QUERY;
    const binding = bindPanel(panel, (message) => this.handle(message));
    this.post = binding.post;
    this.relationships = new RelationshipService({
      table: target.table,
      adapter: () => this.adapter(),
      post: (message) => this.post(message),
      open: (table, query) =>
        TablePanel.show(this.extensionUri, this.manager, this.state, {
          connectionId: this.target.connectionId,
          database: this.target.database,
          table,
          kind: 'table',
          query,
        }),
      showError: (message) => void vscode.window.showErrorMessage(message),
    });
    panel.onDidDispose(() => binding.disposable.dispose());
    panel.webview.html = renderHtml(panel.webview, extensionUri, 'table');
  }

  private async handle(message: WebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        return this.load();
      case 'loadPage':
        this.offset = Number.isInteger(message.offset) && message.offset >= 0 ? message.offset : 0;
        this.sort = this.validSort(message.sort);
        if (message.query !== undefined) {
          try {
            this.query = validateTableQuery(message.query, this.columns);
          } catch (error) {
            this.post({ type: 'tableError', error: errorMessage(error) });
            return undefined;
          }
        }
        return this.load();
      case 'saveFilter':
        return this.saveFilter(message.name, message.query);
      case 'deleteFilter':
        return this.deleteFilter(message.name);
      case 'saveColumnLayout':
        return this.saveColumnLayout(message.layout);
      case 'followForeignKey':
        return this.followForeignKey(message.name, message.values);
      case 'loadReferencedBy':
        return this.relationships.loadKeys();
      case 'countReferences':
        return this.relationships.count(message.requestId, message.keyId, message.values);
      case 'openReferences':
        return this.relationships.openReferencing(message.keyId, message.values);
      case 'previewEdits':
        return this.preview(message.edits);
      case 'applyEdits':
        return this.apply(message.edits);
      case 'export':
        return this.export(message.format);
      case 'openQuery':
        await vscode.commands.executeCommand('dataStudio.newQuery', {
          connectionId: this.target.connectionId,
          database: this.target.database,
          table: this.target.table,
        });
        return undefined;
      default:
        return undefined;
    }
  }

  private validSort(sort: SortState | null): SortState | null {
    if (!sort || !this.columns.some((c) => c.name === sort.column)) {
      return null;
    }
    return { column: sort.column, descending: sort.descending === true };
  }

  private adapter(): Promise<DatabaseAdapter> {
    return this.manager.adapter(this.target.connectionId, this.target.database);
  }

  /** Primary-key columns, used as an ORDER BY tiebreaker so paging is stable. */
  private tiebreak(): string[] {
    return this.columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
  }

  private async load(): Promise<void> {
    const sequence = ++this.loadSequence;
    const offset = this.offset;
    const sort = this.sort;
    try {
      const adapter = await this.adapter();
      const columns = await adapter.listColumns(this.target.table);
      this.columns = columns;
      this.foreignKeys ??= (await adapter.listForeignKeys(this.target.table).catch(() => [])).map((fk) => ({
        name: fk.name,
        columns: fk.columns,
        refSchema: fk.refSchema || this.target.table.schema,
        refTable: fk.refTable,
        refColumns: fk.refColumns,
      }));
      const query = this.query;
      const where = buildFilterWhere(adapter.dialect, columns, query);
      const size = pageSize();
      const result = await adapter.query(
        buildSelectPage(adapter.dialect, this.target.table, {
          limit: size,
          offset,
          orderBy: sort ?? undefined,
          tiebreak: this.tiebreak(),
          where: where.text,
        }),
        where.params,
        { maxRows: size, timeoutMs: queryTimeoutMs() },
      );
      // Counting a huge table can be slow; give up quickly and show the page without a total.
      const total = await adapter
        .query(buildCount(adapter.dialect, this.target.table, where.text), where.params, { maxRows: 1, timeoutMs: COUNT_TIMEOUT_MS })
        .then((r) => Number(r.rows[0]?.[0] ?? 0))
        .catch(() => null);
      if (sequence !== this.loadSequence) {
        return;
      }
      const config = this.manager.config(this.target.connectionId);
      const reason = readOnlyReason(this.target, columns, config.readOnly);
      const page: TablePage = {
        table: this.target.table,
        dialect: adapter.dialect,
        columns,
        result,
        offset,
        pageSize: size,
        total,
        sort,
        keyColumns: reason ? [] : this.tiebreak(),
        readOnlyReason: reason,
        query,
        savedFilters: this.savedFilters(),
        columnLayout: this.columnLayout(columns),
        foreignKeys: this.foreignKeys,
        connectionName: config.name,
        environment: config.environment,
      };
      this.post({ type: 'tablePage', page });
    } catch (error) {
      if (sequence === this.loadSequence) {
        this.post({ type: 'tableError', error: errorMessage(error) });
      }
    }
  }

  private keyColumns(): string[] {
    const readOnly = this.manager.config(this.target.connectionId).readOnly;
    return readOnlyReason(this.target, this.columns, readOnly) ? [] : this.columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
  }

  private allSavedFilters(): Record<string, SavedFilter[]> {
    return this.state.get<Record<string, SavedFilter[]>>(SAVED_FILTERS_KEY, {});
  }

  private savedFilters(): SavedFilter[] {
    return this.allSavedFilters()[tableKey(this.target)] ?? [];
  }

  private async saveFilter(rawName: unknown, rawQuery: unknown): Promise<void> {
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    if (!name || name.length > 60) {
      this.post({ type: 'tableError', error: 'Give the filter a name of at most 60 characters.' });
      return;
    }
    try {
      const query = validateTableQuery(rawQuery, this.columns);
      const others = this.savedFilters().filter((f) => f.name !== name);
      await this.storeSavedFilters([...others, { name, query }].slice(-MAX_SAVED_FILTERS));
    } catch (error) {
      this.post({ type: 'tableError', error: errorMessage(error) });
    }
  }

  private async deleteFilter(rawName: unknown): Promise<void> {
    try {
      await this.storeSavedFilters(this.savedFilters().filter((f) => f.name !== rawName));
    } catch (error) {
      this.post({ type: 'tableError', error: errorMessage(error) });
    }
  }

  /** Stores the list and sends it to the webview without reloading rows, so unsaved edits survive. */
  private async storeSavedFilters(list: readonly SavedFilter[]): Promise<void> {
    await this.state.update(SAVED_FILTERS_KEY, { ...this.allSavedFilters(), [tableKey(this.target)]: list });
    this.post({ type: 'savedFilters', filters: list });
  }

  private allColumnLayouts(): Record<string, unknown> {
    const stored = this.state.get<unknown>(COLUMN_LAYOUTS_KEY, {});
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  }

  /** The remembered layout, fitted to the table's current columns (dropped columns are forgotten). */
  private columnLayout(columns: readonly ColumnInfo[]): ColumnLayout | undefined {
    const stored = this.allColumnLayouts()[tableKey(this.target)];
    if (stored === undefined) return undefined;
    const layout = sanitizeColumnLayout(stored, columns.map((c) => c.name));
    return isEmptyLayout(layout) ? undefined : layout;
  }

  private async saveColumnLayout(raw: unknown): Promise<void> {
    const key = tableKey(this.target);
    // Before the first load the columns are unknown: keep the keys, they are checked again when read.
    const layout = sanitizeColumnLayout(raw, this.columns.length ? this.columns.map((c) => c.name) : undefined);
    try {
      await this.state.update(COLUMN_LAYOUTS_KEY, withColumnLayout(this.allColumnLayouts(), key, layout));
    } catch (error) {
      log.warn(`Could not remember the column layout of ${this.target.table.name}: ${errorMessage(error)}`);
    }
  }

  /** Opens the referenced table filtered to the row this foreign key points at. */
  private async followForeignKey(name: unknown, rawValues: unknown): Promise<void> {
    const fk = this.foreignKeys?.find((f) => f.name === name);
    if (!fk || !Array.isArray(rawValues) || rawValues.length !== fk.refColumns.length) {
      return;
    }
    const filters = fk.refColumns.map((column, i): ColumnFilter => {
      const value: unknown = rawValues[i];
      return value === null || value === undefined
        ? { column, op: 'isNull', value: '' }
        : { column, op: 'eq', value: typeof value === 'object' ? JSON.stringify(value) : String(value) };
    });
    const table: TableRef = { schema: fk.refSchema, name: fk.refTable };
    let query: TableQuery;
    try {
      // The referenced columns must exist, or the filter would silently match nothing.
      const refColumns = await (await this.adapter()).listColumns(table);
      query = validateTableQuery({ filters, search: '', where: '' }, refColumns);
    } catch (error) {
      const message = `Cannot follow ${fk.name} to ${fk.refTable}: ${errorMessage(error)}`;
      log.warn(message);
      void vscode.window.showErrorMessage(message);
      return;
    }
    TablePanel.show(this.extensionUri, this.manager, this.state, {
      connectionId: this.target.connectionId,
      database: this.target.database,
      table,
      kind: 'table',
      query,
    });
  }

  private async buildStatements(rawEdits: unknown) {
    const adapter = await this.adapter();
    const comparable = new Set(this.columns.filter((c) => isComparableType(c.dataType)).map((c) => c.name));
    const edits = validateEdits(rawEdits, this.columns.map((c) => c.name), this.keyColumns()).map((edit) =>
      edit.kind === 'update' && edit.expected
        ? { ...edit, expected: Object.fromEntries(Object.entries(edit.expected).filter(([c]) => comparable.has(c))) }
        : edit,
    );
    return { adapter, statements: buildEditStatements(adapter.dialect, this.target.table, edits) };
  }

  private async preview(rawEdits: unknown): Promise<void> {
    try {
      const { adapter, statements } = await this.buildStatements(rawEdits);
      this.post({
        type: 'editPreview',
        statements: statements.map((s) => renderForPreview(adapter.dialect, s)),
        error: null,
      });
    } catch (error) {
      this.post({ type: 'editPreview', statements: [], error: errorMessage(error) });
    }
  }

  private async apply(rawEdits: unknown): Promise<void> {
    try {
      const { adapter, statements } = await this.buildStatements(rawEdits);
      const config = this.manager.config(this.target.connectionId);
      if (config.environment === 'production') {
        const answer = await vscode.window.showWarningMessage(
          `Apply ${statements.length} change(s) to ${this.target.table.name} on PRODUCTION (${config.name})?`,
          { modal: true },
          'Apply',
        );
        if (answer !== 'Apply') {
          this.post({ type: 'editApplied', ok: false, message: 'Not applied. Nothing was changed.' });
          return;
        }
      }
      const affected = await adapter.executeInTransaction(statements);
      log.info(`Saved ${statements.length} edit statement(s) to ${qualifiedName(adapter.dialect, this.target.table)}; ${affected} row(s) changed`);
      this.post({ type: 'editApplied', ok: true, message: `Saved. ${affected} row(s) changed.` });
      await this.load();
    } catch (error) {
      log.warn(`Saving edits to ${this.target.table.name} failed: ${errorMessage(error)}`);
      this.post({ type: 'editApplied', ok: false, message: errorMessage(error) });
    }
  }

  private async export(format: ExportFormat): Promise<void> {
    const adapter = await this.adapter();
    const limit = maxRows();
    // Export what the tab shows: the same filters and sort, without paging.
    const where = buildFilterWhere(adapter.dialect, this.columns, this.query);
    const sql = buildSelectPage(adapter.dialect, this.target.table, {
      limit: limit + 1,
      offset: 0,
      orderBy: this.sort ?? undefined,
      tiebreak: this.tiebreak(),
      where: where.text,
    });
    const result = await adapter.query(sql, where.params, { maxRows: limit, timeoutMs: queryTimeoutMs() });
    await exportResult({ ...result, sql: `SELECT * FROM ${qualifiedName(adapter.dialect, this.target.table)}` }, format, this.target.table.name);
  }
}
