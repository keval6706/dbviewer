import * as vscode from 'vscode';
import { exportResult } from '../export/exporter';
import { rerunAvailability } from '../features/plan/rerunCheck';
import type { HostMessage, WebviewMessage } from '../shared/protocol';
import type { QueryResult } from '../shared/types';
import { errorMessage } from '../util/errors';
import { log } from '../util/log';
import { bindPanel, renderHtml, webviewOptions } from './html';

/** Shows query results beside the SQL editor. One panel per SQL document. */
export class ResultsPanel {
  private static readonly panels = new Map<string, ResultsPanel>();
  private results: readonly QueryResult[] = [];
  private lastError: string | null = null;
  /** Re-runs the last run through the normal runner (and its guard); set by the runner. */
  private rerun: (() => Promise<void>) | undefined;
  /** True from running() until show(), so auto-refresh never stacks runs. */
  private inProgress = false;
  private rerunning = false;
  private lastMessage: HostMessage | undefined;
  private ready = false;
  /** Cancels the run in progress, if any. */
  private controller: AbortController | undefined;
  private disposed = false;
  private readonly post: ReturnType<typeof bindPanel>['post'];

  static for(extensionUri: vscode.Uri, documentUri: vscode.Uri, title: string): ResultsPanel {
    const key = documentUri.toString();
    const existing = ResultsPanel.panels.get(key);
    if (existing) {
      existing.panel.reveal(vscode.ViewColumn.Beside, true);
      return existing;
    }
    const panel = vscode.window.createWebviewPanel(
      'dataStudio.results',
      `Results: ${title}`,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      webviewOptions(extensionUri),
    );
    panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'database.svg');
    const instance = new ResultsPanel(panel, extensionUri, title);
    ResultsPanel.panels.set(key, instance);
    panel.onDidDispose(() => ResultsPanel.panels.delete(key));
    return instance;
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    private readonly title: string,
  ) {
    const binding = bindPanel(panel, (message) => this.handle(message));
    this.post = binding.post;
    panel.onDidDispose(() => {
      // Closing the results tab stops whatever is still running for it.
      this.disposed = true;
      this.controller?.abort();
      binding.disposable.dispose();
    });
    panel.webview.html = renderHtml(panel.webview, extensionUri, 'results');
  }

  /** Starts a new run: any earlier run still in progress is cancelled first. */
  startRun(): AbortSignal {
    this.controller?.abort();
    this.controller = new AbortController();
    return this.controller.signal;
  }

  /** False once a newer run started or the tab closed; that run's results must not be shown. */
  isCurrent(signal: AbortSignal): boolean {
    return !this.disposed && this.controller?.signal === signal;
  }

  /** Lets the webview's auto-refresh re-run the last run. Replaces any earlier callback. */
  setRerun(rerun: () => Promise<void>): void {
    this.rerun = rerun;
    this.sendRerunState();
  }

  running(): void {
    this.inProgress = true;
    this.send({ type: 'queryResults', title: this.title, results: this.results, error: null, running: true });
  }

  show(results: readonly QueryResult[], error: string | null): void {
    this.results = results;
    this.lastError = error;
    this.inProgress = false;
    this.send({ type: 'queryResults', title: this.title, results, error, running: false });
    this.sendRerunState();
  }

  private sendRerunState(): void {
    if (this.disposed || !this.ready) return;
    const { available, reason } = rerunAvailability(this.rerun !== undefined, this.results, this.lastError);
    // Not stored as lastMessage: it is re-sent after every run and on ready.
    this.post({ type: 'autoRefreshState', available, reason });
  }

  /** An auto-refresh tick. Skipped while a run is going; refused unless the last run only read. */
  private async rerunFromTimer(): Promise<void> {
    if (!this.rerun || this.inProgress || this.rerunning) return;
    if (!rerunAvailability(true, this.results, this.lastError).available) {
      this.sendRerunState();
      return;
    }
    this.rerunning = true;
    try {
      await this.rerun();
    } catch (error) {
      log.warn(`Auto-refresh failed: ${errorMessage(error)}`);
      this.show(this.results, `Auto-refresh stopped: ${errorMessage(error)}`);
    } finally {
      this.rerunning = false;
    }
  }

  /** Messages sent before the webview loads are replayed once it reports ready. */
  private send(message: HostMessage): void {
    if (this.disposed) {
      return;
    }
    this.lastMessage = message;
    if (this.ready) {
      this.post(message);
    }
  }

  private async handle(message: WebviewMessage): Promise<void> {
    if (message.type === 'ready') {
      this.ready = true;
      if (this.lastMessage) {
        this.post(this.lastMessage);
      }
      this.sendRerunState();
      return;
    }
    if (message.type === 'rerunQuery') {
      await this.rerunFromTimer();
      return;
    }
    if (message.type === 'cancelQuery') {
      this.controller?.abort();
      return;
    }
    if (message.type === 'export') {
      const result = this.results[message.resultIndex];
      if (result) {
        await exportResult(result, message.format === 'json' || message.format === 'xlsx' ? message.format : 'csv', `${this.title}-result-${message.resultIndex + 1}`);
      }
    }
  }
}
