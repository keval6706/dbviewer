/**
 * The "Import Data" tab: picks and parses a file on the host, shows a preview and mapping in the
 * webview, then runs the import here with progress and Cancel.
 */
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { effectiveDatabase } from '../../connections/manager';
import type { ImportHostMessage, ImportWebviewMessage, ParseOptions } from '../../shared/importProtocol';
import type { ColumnInfo, TableRef } from '../../shared/types';
import { bindFeaturePanel, renderHtml, webviewOptions } from '../../webview/html';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import type { FeatureContext } from '../context';
import { confirmImport, refusalReason } from './confirm';
import { autoMatch, validateMapping, validateOptions, validateParseOptions } from './mapping';
import type { ParsedTable } from './parse';
import { runImport } from './runImport';
import { defaultParseOptions, loadSourceFile, type SourceFile } from './sourceFile';

export interface ImportTarget {
  readonly connectionId: string;
  readonly database?: string;
  readonly table: TableRef;
}

const PREVIEW_ROWS = 50;
const PROGRESS_INTERVAL_MS = 150;
const open = new Map<string, ImportPanel>();

function keyOf(target: ImportTarget): string {
  return JSON.stringify([target.connectionId, target.database ?? '', target.table.schema, target.table.name]);
}

export class ImportPanel {
  private readonly panel: vscode.WebviewPanel;
  private readonly post: (message: ImportHostMessage) => void;
  private columns: readonly ColumnInfo[] = [];
  private source: SourceFile | null = null;
  private parsed: ParsedTable | null = null;
  private running: AbortController | null = null;

  static show(ctx: FeatureContext, target: ImportTarget): void {
    const key = keyOf(target);
    const existing = open.get(key);
    if (existing) {
      existing.panel.reveal();
      return;
    }
    open.set(key, new ImportPanel(ctx, target, key));
  }

  private constructor(
    private readonly ctx: FeatureContext,
    private readonly target: ImportTarget,
    key: string,
  ) {
    this.panel = vscode.window.createWebviewPanel('dataStudio.import', `Import · ${target.table.name}`, vscode.ViewColumn.Active, webviewOptions(ctx.extensionUri));
    this.panel.iconPath = new vscode.ThemeIcon('cloud-upload');
    this.panel.webview.html = renderHtml(this.panel.webview, ctx.extensionUri, 'import');
    const binding = bindFeaturePanel<ImportWebviewMessage, ImportHostMessage>(this.panel, (message) => this.onMessage(message));
    this.post = binding.post;
    this.panel.onDidDispose(() => {
      open.delete(key);
      this.running?.abort();
      binding.disposable.dispose();
    });
  }

  private async onMessage(message: ImportWebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        return this.loadTarget();
      case 'pickFile':
        return this.pickFile();
      case 'reparse':
        return this.reparse(message.options);
      case 'start':
        return this.start(message.mapping, message.options);
      case 'cancel':
        this.running?.abort();
        return;
    }
  }

  private async loadTarget(): Promise<void> {
    try {
      const config = this.ctx.manager.config(this.target.connectionId);
      const adapter = await this.ctx.manager.adapter(this.target.connectionId, this.target.database);
      this.columns = await adapter.listColumns(this.target.table);
      if (this.columns.length === 0) throw new Error(`Table ${this.target.table.name} was not found or has no columns.`);
      this.post({
        type: 'target',
        target: {
          connectionName: config.name,
          environment: config.environment,
          readOnly: config.readOnly,
          dialect: config.dialect,
          database: effectiveDatabase(config, this.target.database),
          schema: this.target.table.schema,
          table: this.target.table.name,
          columns: this.columns,
        },
      });
    } catch (error) {
      this.post({ type: 'targetError', message: errorMessage(error) });
    }
  }

  private async pickFile(): Promise<void> {
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: false,
      openLabel: 'Import',
      filters: { 'Data files': ['csv', 'tsv', 'txt', 'tab', 'json', 'ndjson', 'jsonl', 'xlsx'] },
    });
    const path = picked?.[0]?.fsPath;
    if (!path) return;
    this.post({ type: 'parsing', fileName: path });
    try {
      this.source = await loadSourceFile(path);
      this.parseAndSend(defaultParseOptions(this.source.format));
    } catch (error) {
      this.source = null;
      this.parsed = null;
      this.post({ type: 'fileError', message: errorMessage(error) });
    }
  }

  private async reparse(raw: ParseOptions): Promise<void> {
    if (!this.source) return;
    try {
      this.parseAndSend(validateParseOptions(raw));
    } catch (error) {
      this.post({ type: 'fileError', message: errorMessage(error) });
    }
  }

  private parseAndSend(options: ParseOptions): void {
    const source = this.source!;
    this.parsed = source.parse(options);
    this.post({
      type: 'file',
      file: {
        fileName: source.fileName,
        sizeBytes: source.sizeBytes,
        format: source.format,
        sheets: source.sheets,
        options: { ...options, sheet: options.sheet || source.sheets[0] || '' },
        columns: this.parsed.columns,
        preview: this.parsed.rows.slice(0, PREVIEW_ROWS),
        totalRows: this.parsed.rows.length,
        mapping: autoMatch(this.parsed.columns, this.columns),
      },
    });
  }

  private async start(rawMapping: unknown, rawOptions: unknown): Promise<void> {
    if (this.running) return;
    try {
      if (!this.parsed) throw new Error('Choose a file first.');
      const parsed = this.parsed;
      const config = this.ctx.manager.config(this.target.connectionId);
      const refusal = refusalReason(config);
      if (refusal) throw new Error(refusal);
      const mapping = validateMapping(rawMapping, this.columns, parsed.columns.length);
      const options = validateOptions(rawOptions);
      if (!(await confirmImport(config, this.target.table.name, parsed.rows.length, options))) {
        this.post({ type: 'done', summary: { status: 'cancelled', inserted: 0, skipped: 0, deleted: null, errors: [], moreErrors: 0, durationMs: 0, message: 'Not started.' } });
        return;
      }
      await this.execute({ dialect: config.dialect, table: this.target.table, tableColumns: this.columns, mapping, options, rows: parsed.rows });
    } catch (error) {
      this.post({
        type: 'done',
        summary: { status: 'failed', inserted: 0, skipped: 0, deleted: null, errors: [], moreErrors: 0, durationMs: 0, message: errorMessage(error) },
      });
    }
  }

  private async execute(job: Parameters<typeof runImport>[1]): Promise<void> {
    const controller = new AbortController();
    this.running = controller;
    // Server databases get a session of their own, so the open transaction never mixes with other tabs.
    const channel = job.dialect === 'sqlite' ? undefined : `import:${randomUUID()}`;
    const { connectionId, database } = this.target;
    let last = 0;
    try {
      const adapter = await this.ctx.manager.adapter(connectionId, database, channel);
      log.info(`Import into ${job.table.name}: ${job.rows.length} row(s), mode ${job.options.mode}`);
      const summary = await runImport(adapter, job, {
        signal: controller.signal,
        onProgress: (progress) => {
          const now = Date.now();
          if (now - last >= PROGRESS_INTERVAL_MS || progress.processed === progress.total) {
            last = now;
            this.post({ type: 'progress', progress });
          }
        },
      });
      log.info(`Import into ${job.table.name} ${summary.status}: ${summary.inserted} inserted, ${summary.skipped} skipped`);
      this.post({ type: 'done', summary });
    } finally {
      this.running = null;
      if (channel) await this.ctx.manager.closeChannel(connectionId, database, channel);
    }
  }
}
