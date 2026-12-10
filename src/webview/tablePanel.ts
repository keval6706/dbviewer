import * as vscode from 'vscode';
import type { DatabaseAdapter, TableKind } from '../adapters/types';
import { isBinaryType, isComparableType } from '../adapters/values';
import type { ConnectionManager } from '../connections/manager';
import { exportResult } from '../export/exporter';
import type { SortState, TablePage, WebviewMessage } from '../shared/protocol';
import type { ColumnInfo, TableRef } from '../shared/types';
import { buildCount, buildEditStatements, buildSelectPage, qualifiedName, renderForPreview } from '../sql/dialect';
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
}

const READ_ONLY_KINDS: Readonly<Record<Exclude<TableKind, 'table'>, string>> = {
  view: 'Views are read-only.',
  materializedView: 'Materialized views are read-only; refresh them with REFRESH MATERIALIZED VIEW.',
  foreignTable: 'Foreign tables are read-only here.',
};

function readOnlyReason(target: TableTarget, columns: readonly ColumnInfo[]): string | null {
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
  private readonly post: ReturnType<typeof bindPanel>['post'];

  static show(extensionUri: vscode.Uri, manager: ConnectionManager, target: TableTarget): void {
    const key = `${target.connectionId}|${target.database ?? ''}|${target.table.schema}|${target.table.name}`;
    const existing = TablePanel.open.get(key);
    if (existing) {
      existing.panel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'dataStudio.table',
      target.database ? `${target.table.name} (${target.database})` : target.table.name,
      vscode.ViewColumn.Active,
      webviewOptions(extensionUri),
    );
    panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'database.svg');
    const instance = new TablePanel(panel, extensionUri, manager, target);
    TablePanel.open.set(key, instance);
    panel.onDidDispose(() => TablePanel.open.delete(key));
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    private readonly manager: ConnectionManager,
    private readonly target: TableTarget,
  ) {
    const binding = bindPanel(panel, (message) => this.handle(message));
    this.post = binding.post;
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
        return this.load();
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
      const size = pageSize();
      const result = await adapter.query(
        buildSelectPage(adapter.dialect, this.target.table, {
          limit: size,
          offset,
          orderBy: sort ?? undefined,
          tiebreak: this.tiebreak(),
        }),
        [],
        { maxRows: size, timeoutMs: queryTimeoutMs() },
      );
      // Counting a huge table can be slow; give up quickly and show the page without a total.
      const total = await adapter
        .query(buildCount(adapter.dialect, this.target.table), [], { maxRows: 1, timeoutMs: COUNT_TIMEOUT_MS })
        .then((r) => Number(r.rows[0]?.[0] ?? 0))
        .catch(() => null);
      if (sequence !== this.loadSequence) {
        return;
      }
      const reason = readOnlyReason(this.target, columns);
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
      };
      this.post({ type: 'tablePage', page });
    } catch (error) {
      if (sequence === this.loadSequence) {
        this.post({ type: 'tableError', error: errorMessage(error) });
      }
    }
  }

  private keyColumns(): string[] {
    return readOnlyReason(this.target, this.columns) ? [] : this.columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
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
      const affected = await adapter.executeInTransaction(statements);
      log.info(`Saved ${statements.length} edit statement(s) to ${qualifiedName(adapter.dialect, this.target.table)}; ${affected} row(s) changed`);
      this.post({ type: 'editApplied', ok: true, message: `Saved. ${affected} row(s) changed.` });
      await this.load();
    } catch (error) {
      log.warn(`Saving edits to ${this.target.table.name} failed: ${errorMessage(error)}`);
      this.post({ type: 'editApplied', ok: false, message: errorMessage(error) });
    }
  }

  private async export(format: 'csv' | 'json'): Promise<void> {
    const adapter = await this.adapter();
    const limit = maxRows();
    const sql = buildSelectPage(adapter.dialect, this.target.table, {
      limit: limit + 1,
      offset: 0,
      orderBy: this.sort ?? undefined,
      tiebreak: this.tiebreak(),
    });
    const result = await adapter.query(sql, [], { maxRows: limit, timeoutMs: queryTimeoutMs() });
    await exportResult({ ...result, sql: `SELECT * FROM ${qualifiedName(adapter.dialect, this.target.table)}` }, format, this.target.table.name);
  }
}
