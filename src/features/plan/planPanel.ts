import * as vscode from 'vscode';
import type { Plan, PlanHostMessage, PlanWebviewMessage } from '../../shared/planProtocol';
import { bindFeaturePanel, renderHtml, webviewOptions } from '../../webview/html';

/** What was explained; kept on the host so a refresh never takes SQL from the webview. */
export interface ExplainRequest {
  readonly connectionId: string;
  readonly database: string | undefined;
  readonly sql: string;
  readonly analyze: boolean;
  readonly title: string;
}

export type ExplainExecutor = (request: ExplainRequest, signal: AbortSignal) => Promise<Plan | null>;

/** Shows execution plans for one SQL document, beside it. */
export class PlanPanel {
  private static readonly panels = new Map<string, PlanPanel>();
  private lastMessage: PlanHostMessage | undefined;
  private ready = false;
  private disposed = false;
  private controller: AbortController | undefined;
  private request: ExplainRequest | undefined;
  private readonly post: (message: PlanHostMessage) => void;

  static for(extensionUri: vscode.Uri, documentUri: vscode.Uri, title: string, execute: ExplainExecutor): PlanPanel {
    const key = documentUri.toString();
    const existing = PlanPanel.panels.get(key);
    if (existing) {
      existing.panel.reveal(vscode.ViewColumn.Beside, true);
      return existing;
    }
    const panel = vscode.window.createWebviewPanel(
      'dataStudio.plan',
      `Plan: ${title}`,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      webviewOptions(extensionUri),
    );
    panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'database.svg');
    const instance = new PlanPanel(panel, extensionUri, execute);
    PlanPanel.panels.set(key, instance);
    panel.onDidDispose(() => PlanPanel.panels.delete(key));
    return instance;
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    private readonly execute: ExplainExecutor,
  ) {
    const binding = bindFeaturePanel<PlanWebviewMessage, PlanHostMessage>(panel, (message) => this.handle(message));
    this.post = binding.post;
    panel.onDidDispose(() => {
      this.disposed = true;
      this.controller?.abort();
      binding.disposable.dispose();
    });
    panel.webview.html = renderHtml(panel.webview, extensionUri, 'plan');
  }

  /** Explains `request`, replacing whatever the panel showed; an earlier run still going is cancelled. */
  async run(request: ExplainRequest): Promise<void> {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.request = request;
    this.send({ type: 'planLoading', title: request.title, sql: request.sql, analyze: request.analyze });
    try {
      const plan = await this.execute(request, controller.signal);
      if (this.controller !== controller) return;
      if (plan) {
        this.send({ type: 'plan', title: request.title, plan });
      } else {
        // The user declined a confirmation: nothing ran.
        this.send({ type: 'planError', title: request.title, sql: request.sql, analyze: request.analyze, error: 'Not run.' });
      }
    } catch (error) {
      if (this.controller !== controller) return;
      const message = controller.signal.aborted ? 'Cancelled.' : error instanceof Error ? error.message : String(error);
      this.send({ type: 'planError', title: request.title, sql: request.sql, analyze: request.analyze, error: message });
    } finally {
      if (this.controller === controller) this.controller = undefined;
    }
  }

  private send(message: PlanHostMessage): void {
    if (this.disposed) return;
    this.lastMessage = message;
    if (this.ready) this.post(message);
  }

  private async handle(message: PlanWebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        this.ready = true;
        if (this.lastMessage) this.post(this.lastMessage);
        return;
      case 'cancel':
        this.controller?.abort();
        return;
      case 'refresh':
        if (this.request && !this.controller) await this.run(this.request);
        return;
      default:
        return;
    }
  }
}
