import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import * as vscode from 'vscode';
import type { CsvFileInfo, CsvHostMessage, CsvOptions, CsvPage, CsvQuery, CsvWebviewMessage } from '../../shared/csvViewerProtocol';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import { bindFeaturePanel, copyToClipboard, renderHtml, webviewOptions } from '../../webview/html';
import type { FeatureContext } from '../context';
import { fileSystemMessage } from '../openedFiles/errors';
import { CsvDocument, CsvFormatError, MAX_COLUMNS } from './document';
import { readText } from './encoding';
import { readOptions, readQuery } from './messages';
import { CsvQueryError, CsvRows } from './paging';

/** The whole file is held in memory. */
export const MAX_FILE_BYTES = 500 * 1024 * 1024;
/** Programs often write a file in several steps. */
const CHANGE_DELAY_MS = 300;
/** How often a visible tab compares the file with what it read. */
const CHECK_INTERVAL_MS = 2000;

const FIRST_PAGE: CsvQuery = { offset: 0, search: '', sort: null };

/** What the e2e tests can see of an open viewer. */
export interface CsvViewerStatus {
  readonly uri: vscode.Uri;
  readonly file: CsvFileInfo | undefined;
  readonly page: CsvPage | undefined;
  readonly failure: string | undefined;
  /** Handles a message as if the page had sent it. */
  readonly send: (message: CsvWebviewMessage) => Promise<void>;
}

/** One tab showing a CSV file. It reads the file itself: there is no connection, and the file is never written. */
export class CsvViewerPage {
  private readonly post: (message: CsvHostMessage) => void;
  private readonly disposables: vscode.Disposable[] = [];
  private rows: CsvRows | undefined;
  private file: CsvFileInfo | undefined;
  private page: CsvPage | undefined;
  private failure: string | undefined;
  private options: CsvOptions = { hasHeader: true, delimiter: 'auto' };
  private changeTimer: NodeJS.Timeout | undefined;
  /** The rows the user asked for last, also when they are not shown yet. */
  private wanted: CsvQuery = FIRST_PAGE;
  /** A newer load or the close of the tab ends a load, and any query on the rows read before. */
  private loads = 0;
  /** A newer query ends a query. */
  private queries = 0;
  private loading = false;
  /** The file's time and size when it was last read; undefined when there was no file. */
  private loadedVersion: string | undefined;

  constructor(
    ctx: FeatureContext,
    panel: vscode.WebviewPanel,
    private readonly uri: vscode.Uri,
  ) {
    const { enableScripts, localResourceRoots } = webviewOptions(ctx.extensionUri);
    panel.webview.options = { enableScripts, localResourceRoots };
    panel.webview.html = renderHtml(panel.webview, ctx.extensionUri, 'csvViewer');
    const binding = bindFeaturePanel<CsvWebviewMessage, CsvHostMessage>(panel, (message) => this.handle(message));
    this.post = binding.post;
    this.disposables.push(binding.disposable, this.watchFile(panel));
    panel.onDidDispose(() => this.dispose());
  }

  status(): CsvViewerStatus {
    return { uri: this.uri, file: this.file, page: this.page, failure: this.failure, send: (message) => this.handle(message) };
  }

  private dispose(): void {
    this.loads += 1;
    clearTimeout(this.changeTimer);
    this.rows = undefined;
    this.disposables.forEach((d) => d.dispose());
  }

  private get fileName(): string {
    return basename(this.uri.path);
  }

  private get canQuery(): boolean {
    return this.uri.scheme === 'file' && /\.[ct]sv$/i.test(this.uri.path);
  }

  /**
   * Shows changes made to the file in an editor or by another program. VS Code reports them quickly, but not
   * those from before its watcher has started, nor on some network drives. So a visible tab also looks itself.
   */
  private watchFile(panel: vscode.WebviewPanel): vscode.Disposable {
    // Every file of the folder, because the name can contain characters with a meaning in patterns.
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.joinPath(this.uri, '..'), '*'), false, false, true);
    const changed = (uri: vscode.Uri): void => {
      if (uri.toString() !== this.uri.toString()) return;
      clearTimeout(this.changeTimer);
      this.changeTimer = setTimeout(() => void this.loadIfChanged(), CHANGE_DELAY_MS);
    };
    watcher.onDidChange(changed);
    watcher.onDidCreate(changed);
    const timer = setInterval(() => {
      if (panel.visible) void this.loadIfChanged();
    }, CHECK_INTERVAL_MS);
    return vscode.Disposable.from(watcher, { dispose: () => clearInterval(timer) });
  }

  private async loadIfChanged(): Promise<void> {
    // A file that keeps growing would otherwise never finish loading; the next check sees the change.
    if (this.loading) return;
    const { loads } = this;
    const now = await this.fileFacts().catch(() => undefined);
    // Without a file, the rows read before stay.
    if (now && now.version !== this.loadedVersion && loads === this.loads) await this.load();
  }

  private async fileFacts(): Promise<{ readonly size: number; readonly version: string }> {
    const { size, time } =
      this.uri.scheme === 'file'
        ? await stat(this.uri.fsPath).then((facts) => ({ size: facts.size, time: facts.mtimeMs }))
        : await vscode.workspace.fs.stat(this.uri).then((facts) => ({ size: facts.size, time: facts.mtime }));
    return { size, version: `${time}:${size}` };
  }

  /** Reads the file again and shows the same rows as before where possible. */
  async load(): Promise<void> {
    const load = ++this.loads;
    const cancelled = (): boolean => load !== this.loads;
    this.loading = true;
    if (!this.file) this.post({ type: 'loading', fileName: this.fileName });
    try {
      const bytes = await this.readBytes();
      if (cancelled()) return;
      const document = await CsvDocument.open(readText(bytes), this.options, { cancelled });
      if (!document) return;
      const rows = new CsvRows(document);
      const page = await this.wantedPage(rows, cancelled);
      if (!page || cancelled()) return;
      this.rows = rows;
      this.file = this.describe(document, bytes.length);
      this.page = page;
      this.wanted = page.query;
      this.failure = undefined;
      this.post({ type: 'file', file: this.file, page });
    } catch (error) {
      if (cancelled()) return;
      this.fail(error);
    } finally {
      if (!cancelled()) this.loading = false;
    }
  }

  private fail(error: unknown): void {
    const message = fileSystemMessage(error) ?? errorMessage(error);
    if (!(error instanceof CsvFormatError)) log.warn(`Opening ${this.uri.fsPath} failed: ${errorMessage(error)}`);
    this.rows = undefined;
    this.file = undefined;
    this.page = undefined;
    this.failure = message;
    this.post({ type: 'failed', fileName: this.fileName, message, canQuery: this.canQuery && !(error instanceof CsvFormatError) });
  }

  private async readBytes(): Promise<Buffer> {
    this.loadedVersion = undefined;
    // From before reading: a change during it must count as a later one.
    const { size, version } = await this.fileFacts();
    this.loadedVersion = version;
    if (size > MAX_FILE_BYTES) {
      const megabytes = (n: number): string => `${Math.round(n / (1024 * 1024)).toLocaleString('en-US')} MB`;
      throw new Error(`This file is ${megabytes(size)}. The CSV viewer opens files of up to ${megabytes(MAX_FILE_BYTES)}.`);
    }
    return this.uri.scheme === 'file' ? readFile(this.uri.fsPath) : Buffer.from(await vscode.workspace.fs.readFile(this.uri));
  }

  /** After a reload the search and the sorting stay, unless they no longer work. */
  private async wantedPage(rows: CsvRows, cancelled: () => boolean): Promise<CsvPage | undefined> {
    for (;;) {
      const { wanted } = this;
      const query = readQuery(wanted, rows.document.columns.length) ?? { ...wanted, sort: null };
      const page = await rows.page(query, cancelled).catch((error: unknown) => {
        if (error instanceof CsvQueryError) return rows.page(FIRST_PAGE, cancelled);
        throw error;
      });
      // The user may have searched or sorted in the meantime.
      if (wanted === this.wanted || cancelled()) return page;
    }
  }

  private describe(document: CsvDocument, sizeBytes: number): CsvFileInfo {
    return {
      fileName: this.fileName,
      path: this.uri.scheme === 'file' ? this.uri.fsPath : this.uri.toString(true),
      sizeBytes,
      encoding: document.encoding,
      options: this.options,
      delimiter: document.delimiter,
      columns: document.columns,
      columnTypes: document.columnTypes,
      totalColumns: document.totalColumns,
      totalRows: document.rowCount,
      warning: formatWarning(document),
      canQuery: this.canQuery,
    };
  }

  private async handle(message: CsvWebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        if (this.file && this.page) this.post({ type: 'file', file: this.file, page: this.page });
        else if (this.failure !== undefined) this.post({ type: 'failed', fileName: this.fileName, message: this.failure, canQuery: this.canQuery });
        else this.post({ type: 'loading', fileName: this.fileName });
        return;
      case 'reload':
        return this.load();
      case 'query':
        return this.query(message.query);
      case 'options': {
        const options = readOptions(message.options);
        if (!options) return;
        this.options = options;
        // Columns may change: keep the search, not the sorting.
        this.wanted = { ...this.wanted, offset: 0, sort: null };
        return this.load();
      }
      case 'openAsText':
        await vscode.commands.executeCommand('vscode.openWith', this.uri, 'default');
        return;
      case 'queryWithDuckDB':
        if (this.canQuery) await vscode.commands.executeCommand('dataStudio.queryWithDuckDB', this.uri);
        return;
      case 'copyToClipboard':
        return copyToClipboard(message.text);
    }
  }

  private async query(raw: unknown): Promise<void> {
    const { rows } = this;
    const query = rows && readQuery(raw, rows.document.columns.length);
    if (!rows || !query) return;
    this.wanted = query;
    const { loads } = this;
    const id = ++this.queries;
    const cancelled = (): boolean => id !== this.queries || loads !== this.loads;
    try {
      const page = await rows.page(query, cancelled);
      if (!page || cancelled()) return;
      this.page = page;
      this.post({ type: 'page', page });
    } catch (error) {
      if (cancelled()) return;
      this.wanted = this.page?.query ?? FIRST_PAGE;
      this.post({ type: 'queryFailed', message: errorMessage(error) });
    }
  }
}

function formatWarning(document: CsvDocument): string | undefined {
  const { badQuotesRow, totalColumns } = document;
  if (badQuotesRow !== null) {
    const where = badQuotesRow === 0 ? 'the header' : `row ${badQuotesRow.toLocaleString('en-US')}`;
    return `The quotation marks in ${where} don't follow the rules for CSV files. That row, and any others like it, are shown as they are in the file.`;
  }
  if (totalColumns > MAX_COLUMNS) return `Showing the first ${MAX_COLUMNS} of ${totalColumns.toLocaleString('en-US')} columns.`;
  return undefined;
}
