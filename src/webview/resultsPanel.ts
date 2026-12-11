import * as vscode from 'vscode';
import { exportResult } from '../export/exporter';
import { rerunAvailability } from '../features/plan/rerunCheck';
import { applyRun, EMPTY_TABS, type ResultTab, type ResultTabsState, type RunOutput } from '../query/resultTabs';
import type { HostMessage, ResultTabData, StatementMessages, WebviewMessage } from '../shared/protocol';
import type { QueryErrorDetail, QueryResult } from '../shared/types';
import { errorMessage } from '../util/errors';
import { log } from '../util/log';
import { bindPanel, renderHtml, webviewOptions } from './html';
import { applyTabMessage } from './resultTabMessages';

/** What one finished (or failed) run produced. */
export interface RunReport {
  readonly outputs: readonly RunOutput[];
  readonly error: string | null;
  readonly errorDetail?: QueryErrorDetail | null;
  readonly messages?: readonly StatementMessages[];
}

function tabData(tab: ResultTab): ResultTabData {
  return { id: tab.id, title: tab.title, pinned: tab.pinned, run: tab.run, statement: tab.statement, result: tab.result };
}

/** Shows query results beside the SQL editor. One panel per SQL document. */
export class ResultsPanel {
  private static readonly panels = new Map<string, ResultsPanel>();
  private results: readonly QueryResult[] = [];
  private lastError: string | null = null;
  private errorDetail: QueryErrorDetail | null = null;
  private messages: readonly StatementMessages[] = [];
  private tabs: ResultTabsState = EMPTY_TABS;
  /** Re-runs the last run through the normal runner (and its guard); set by the runner. */
  private rerun: (() => Promise<void>) | undefined;
  /** True from running() until show(), so auto-refresh never stacks runs. */
  private inProgress = false;
  private rerunning = false;
  /** False until the first run (or error) is shown; until then the webview shows its placeholder. */
  private shown = false;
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
    this.shown = true;
    this.sendResults();
  }

  /** A run finished: its results replace the unpinned tabs. */
  show(report: RunReport): void {
    this.tabs = applyRun(this.tabs, report.outputs);
    this.results = report.outputs.map((output) => output.result);
    this.lastError = report.error;
    this.errorDetail = report.errorDetail ?? null;
    this.messages = report.messages ?? [];
    this.inProgress = false;
    this.shown = true;
    this.sendResults();
    this.sendRerunState();
  }

  /** Shows an error that stopped a run before it started (or auto-refresh); the tabs stay as they are. */
  showError(error: string): void {
    this.lastError = error;
    this.errorDetail = null;
    this.messages = [];
    this.inProgress = false;
    this.shown = true;
    this.sendResults();
    this.sendRerunState();
  }

  private resultsMessage(): HostMessage {
    return {
      type: 'queryResults',
      title: this.title,
      results: this.results,
      error: this.lastError,
      running: this.inProgress,
      tabs: this.tabs.tabs.map(tabData),
      run: this.tabs.runs,
      messages: this.messages,
      errorDetail: this.errorDetail,
    };
  }

  private sendResults(): void {
    if (!this.disposed && this.ready) {
      this.post(this.resultsMessage());
    }
  }

  private sendRerunState(): void {
    if (this.disposed || !this.ready) return;
    const { available, reason } = rerunAvailability(this.rerun !== undefined, this.results, this.lastError);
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
      this.showError(`Auto-refresh stopped: ${errorMessage(error)}`);
    } finally {
      this.rerunning = false;
    }
  }

  /** The result an export request points at: a tab by id, else the last run's result by index. */
  private exportTarget(message: Extract<WebviewMessage, { type: 'export' }>): QueryResult | undefined {
    if (typeof message.tabId === 'string') {
      return this.tabs.tabs.find((tab) => tab.id === message.tabId)?.result;
    }
    return Number.isInteger(message.resultIndex) ? this.results[message.resultIndex] : undefined;
  }

  private async handle(message: WebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        this.ready = true;
        if (this.shown) this.sendResults();
        this.sendRerunState();
        return;
      case 'rerunQuery':
        await this.rerunFromTimer();
        return;
      case 'cancelQuery':
        this.controller?.abort();
        return;
      case 'export': {
        const result = this.exportTarget(message);
        const tab = this.tabs.tabs.find((t) => t.id === message.tabId);
        if (result) {
          const format = message.format === 'json' || message.format === 'xlsx' ? message.format : 'csv';
          await exportResult(result, format, `${this.title}-${tab ? tab.title : `result-${message.resultIndex + 1}`}`);
        }
        return;
      }
      default: {
        const next = applyTabMessage(this.tabs, message);
        if (next) {
          this.tabs = next;
          // Rows did not change: send only the tab list.
          this.post({ type: 'resultTabs', tabs: next.tabs.map(({ id, title, pinned, run, statement }) => ({ id, title, pinned, run, statement })) });
        }
      }
    }
  }
}
