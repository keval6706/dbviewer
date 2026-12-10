import * as vscode from 'vscode';
import type {
  ScriptRunView,
  ScriptStatement,
  ScriptSummary,
  ScriptsHostMessage,
  ScriptsWebviewMessage,
} from '../../shared/scriptsProtocol';
import { bindFeaturePanel, renderHtml, webviewOptions } from '../../webview/html';

/** What the panel's buttons do; the host decides, the webview only asks. */
export interface ScriptsPanelHandlers {
  readonly stop: () => void;
  readonly rerun: () => Promise<void>;
  readonly runFile: () => Promise<void>;
  readonly runFolder: () => Promise<void>;
  readonly reveal: (index: number) => Promise<void>;
}

/** The single "SQL Script" panel. It keeps the latest run so a reloaded webview can redraw it. */
export class ScriptsPanel implements vscode.Disposable {
  private static current: ScriptsPanel | undefined;
  private view: ScriptRunView | null = null;
  private disposed = false;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly post: (message: ScriptsHostMessage) => void;

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    private readonly handlers: ScriptsPanelHandlers,
  ) {
    panel.webview.html = renderHtml(panel.webview, extensionUri, 'scripts');
    const binding = bindFeaturePanel<ScriptsWebviewMessage, ScriptsHostMessage>(panel, (message) => this.onMessage(message));
    this.post = binding.post;
    this.disposables.push(binding.disposable, panel.onDidDispose(() => this.dispose()));
  }

  /** Opens (or reveals) the panel. */
  static show(extensionUri: vscode.Uri, handlers: ScriptsPanelHandlers): ScriptsPanel {
    if (ScriptsPanel.current) {
      ScriptsPanel.current.panel.reveal(undefined, true);
      return ScriptsPanel.current;
    }
    const panel = vscode.window.createWebviewPanel('dataStudio.scripts', 'SQL Script', { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, webviewOptions(extensionUri));
    ScriptsPanel.current = new ScriptsPanel(panel, extensionUri, handlers);
    return ScriptsPanel.current;
  }

  static get isOpen(): boolean {
    return ScriptsPanel.current !== undefined;
  }

  start(view: ScriptRunView): void {
    this.view = view;
    this.panel.title = `SQL Script: ${view.title}`;
    this.post({ type: 'run', run: view });
  }

  updateStatement(statement: ScriptStatement): void {
    if (!this.view) return;
    const statements = this.view.statements.map((s) => (s.index === statement.index ? statement : s));
    this.view = { ...this.view, statements };
    this.post({ type: 'statement', statement });
  }

  finish(summary: ScriptSummary): void {
    if (!this.view) return;
    this.view = { ...this.view, summary };
    this.post({ type: 'summary', summary });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (ScriptsPanel.current === this) {
      ScriptsPanel.current = undefined;
      // Closing the panel stops a running script rather than leaving it running unseen.
      this.handlers.stop();
    }
    this.disposables.splice(0).forEach((d) => d.dispose());
    this.panel.dispose();
  }

  private async onMessage(message: ScriptsWebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        this.post(this.view ? { type: 'run', run: this.view } : { type: 'idle', message: 'Run a .sql file or a folder of .sql files.' });
        return;
      case 'stop':
        this.handlers.stop();
        return;
      case 'rerun':
        return this.handlers.rerun();
      case 'runFile':
        return this.handlers.runFile();
      case 'runFolder':
        return this.handlers.runFolder();
      case 'reveal': {
        const count = this.view?.statements.length ?? 0;
        if (Number.isInteger(message.index) && message.index >= 0 && message.index < count) {
          return this.handlers.reveal(message.index);
        }
        return;
      }
      default:
        return;
    }
  }
}
