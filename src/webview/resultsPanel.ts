import * as vscode from 'vscode';
import { exportResult } from '../export/exporter';
import type { HostMessage, WebviewMessage } from '../shared/protocol';
import type { QueryResult } from '../shared/types';
import { bindPanel, renderHtml, webviewOptions } from './html';

/** Shows query results beside the SQL editor. One panel per SQL document. */
export class ResultsPanel {
  private static readonly panels = new Map<string, ResultsPanel>();
  private results: readonly QueryResult[] = [];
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

  running(): void {
    this.send({ type: 'queryResults', title: this.title, results: this.results, error: null, running: true });
  }

  show(results: readonly QueryResult[], error: string | null): void {
    this.results = results;
    this.send({ type: 'queryResults', title: this.title, results, error, running: false });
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
      return;
    }
    if (message.type === 'cancelQuery') {
      this.controller?.abort();
      return;
    }
    if (message.type === 'export') {
      const result = this.results[message.resultIndex];
      if (result) {
        await exportResult(result, message.format === 'json' ? 'json' : 'csv', `${this.title}-result-${message.resultIndex + 1}`);
      }
    }
  }
}
