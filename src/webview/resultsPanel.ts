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
    panel.onDidDispose(() => binding.disposable.dispose());
    panel.webview.html = renderHtml(panel.webview, extensionUri, 'results');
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
    if (message.type === 'export') {
      const result = this.results[message.resultIndex];
      if (result) {
        await exportResult(result, message.format === 'json' ? 'json' : 'csv', `${this.title}-result-${message.resultIndex + 1}`);
      }
    }
  }
}
