/** The Compare Data panel: table pickers, the compare run, and sync script generation. */
import * as vscode from 'vscode';
import type {
  CompareHostMessage,
  CompareResultView,
  CompareWebviewMessage,
  TableSelection,
} from '../../shared/compareProtocol';
import { queryTimeoutMs } from '../../query/runner';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import { bindFeaturePanel, renderHtml, webviewOptions } from '../../webview/html';
import type { FeatureContext } from '../context';
import { CompareCatalog, describeTable, listConnections, toCompareColumns, type ResolvedTable } from './catalog';
import { buildPlan, type ComparePlan } from './plan';
import { DEFAULT_MAX_ROWS, runCompare, type CompareOutcome } from './run';
import { buildSyncScript, syncBlockedReason } from './syncScript';
import * as check from './validate';

/** Rows per tab sent to the webview; the full diff stays on the host for the sync script. */
export const DISPLAY_LIMIT = 20_000;
const PROGRESS_INTERVAL_MS = 200;

export function compareMaxRows(): number {
  const value = vscode.workspace.getConfiguration('dataStudio').get<number>('compare.maxRows', DEFAULT_MAX_ROWS);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_MAX_ROWS;
}

interface LastCompare {
  readonly source: ResolvedTable;
  readonly target: ResolvedTable;
  readonly plan: ComparePlan;
  readonly outcome: CompareOutcome;
}

export class ComparePanel {
  private readonly post: (message: CompareHostMessage) => void;
  private readonly catalog: CompareCatalog;
  private running: AbortController | null = null;
  private last: LastCompare | null = null;

  static show(ctx: FeatureContext, preset: TableSelection | null): void {
    const panel = vscode.window.createWebviewPanel(
      'dataStudio.compare',
      preset ? `Compare: ${preset.table}` : 'Compare Data',
      vscode.ViewColumn.Active,
      webviewOptions(ctx.extensionUri),
    );
    panel.iconPath = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'database.svg');
    new ComparePanel(panel, ctx, preset);
  }

  private constructor(
    panel: vscode.WebviewPanel,
    private readonly ctx: FeatureContext,
    private readonly preset: TableSelection | null,
  ) {
    this.catalog = new CompareCatalog(ctx.manager, ctx.store);
    const binding = bindFeaturePanel<CompareWebviewMessage, CompareHostMessage>(panel, (message) => this.handle(message));
    this.post = binding.post;
    panel.onDidDispose(() => {
      this.running?.abort();
      this.last = null;
      binding.disposable.dispose();
      void this.catalog.closeAll();
    });
    panel.webview.html = renderHtml(panel.webview, ctx.extensionUri, 'compare');
  }

  private async handle(message: CompareWebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        return this.post({ type: 'init', connections: listConnections(this.ctx.store), source: this.preset, maxRows: compareMaxRows() });
      case 'listOptions':
        return this.listOptions(message);
      case 'listColumns':
        return this.listColumns(message);
      case 'compare':
        return this.compare(message);
      case 'cancel':
        this.running?.abort();
        return undefined;
      case 'generateScript':
        return this.generateScript();
      default:
        return undefined;
    }
  }

  private async listOptions(message: Extract<CompareWebviewMessage, { type: 'listOptions' }>): Promise<void> {
    const requestId = check.requestId(message.requestId);
    const side = check.side(message.side);
    const level = check.level(message.level);
    try {
      const items = await this.catalog.listOptions(
        level,
        check.name(message.connectionId, 'connection'),
        check.optionalName(message.database, 'database'),
        check.optionalName(message.schema, 'schema'),
      );
      this.post({ type: 'options', requestId, side, level, items, error: null });
    } catch (error) {
      this.post({ type: 'options', requestId, side, level, items: [], error: errorMessage(error) });
    }
  }

  private async listColumns(message: Extract<CompareWebviewMessage, { type: 'listColumns' }>): Promise<void> {
    const requestId = check.requestId(message.requestId);
    const side = check.side(message.side);
    try {
      const resolved = await this.catalog.resolve(check.selection(message.selection, side), side);
      this.post({ type: 'columns', requestId, side, columns: toCompareColumns(resolved.columns), error: null });
    } catch (error) {
      this.post({ type: 'columns', requestId, side, columns: [], error: errorMessage(error) });
    }
  }

  private async compare(message: Extract<CompareWebviewMessage, { type: 'compare' }>): Promise<void> {
    this.running?.abort();
    const controller = new AbortController();
    this.running = controller;
    this.last = null;
    try {
      const source = await this.catalog.resolve(check.selection(message.source, 'source'), 'source');
      const target = await this.catalog.resolve(check.selection(message.target, 'target'), 'target');
      const plan = buildPlan(source.columns, target.columns, {
        keyColumns: check.columnList(message.keyColumns, 'key column'),
        columns: check.columnList(message.columns, 'column'),
      });
      const maxRows = compareMaxRows();
      let lastProgress = 0;
      log.info(`Compare started: ${describeTable(source)} with ${describeTable(target)}`);
      const outcome = await runCompare(source, target, plan, {
        maxRows,
        signal: controller.signal,
        timeoutMs: queryTimeoutMs(),
        onProgress: (sourceRows, targetRows) => {
          const now = Date.now();
          if (now - lastProgress >= PROGRESS_INTERVAL_MS) {
            lastProgress = now;
            this.post({ type: 'progress', sourceRows, targetRows });
          }
        },
      });
      if (this.running !== controller) return;
      log.info(`Compare finished in ${outcome.durationMs} ms: ${outcome.added.length} added, ${outcome.changed.length} changed, ${outcome.removed.length} removed, ${outcome.same} same`);
      this.last = { source, target, plan, outcome };
      this.post({ type: 'result', result: toView(this.last, maxRows) });
    } catch (error) {
      if (this.running !== controller) return;
      const text = controller.signal.aborted ? 'Compare cancelled.' : errorMessage(error);
      if (!controller.signal.aborted) log.warn(`Compare failed: ${text}`);
      this.post({ type: 'compareError', error: text });
    } finally {
      if (this.running === controller) this.running = null;
    }
  }

  private async generateScript(): Promise<void> {
    const last = this.last;
    if (!last) {
      this.post({ type: 'scriptStatus', ok: false, message: 'Run a compare first.' });
      return;
    }
    const blocked = syncBlockedReason(last.source.config.dialect, last.target.config.dialect);
    if (blocked) {
      this.post({ type: 'scriptStatus', ok: false, message: blocked });
      return;
    }
    try {
      const script = buildSyncScript({
        dialect: last.target.config.dialect,
        target: last.target.table,
        plan: last.plan,
        diff: last.outcome,
        sourceLabel: describeTable(last.source),
        targetLabel: describeTable(last.target),
      });
      await this.openScript(script, last.target);
      const note = last.target.config.readOnly ? ' The target connection is read-only, so running it will be refused.' : '';
      this.post({ type: 'scriptStatus', ok: true, message: `Sync script opened in a new editor bound to the target. Review it, then run it.${note}` });
    } catch (error) {
      this.post({ type: 'scriptStatus', ok: false, message: errorMessage(error) });
    }
  }

  private async openScript(script: string, target: ResolvedTable): Promise<void> {
    const document = await vscode.workspace.openTextDocument({ language: 'sql', content: script });
    await this.ctx.editors.set(document, target.config.id, target.selection.database ?? undefined);
    await vscode.window.showTextDocument(document, { preview: false });
    this.ctx.refreshCodeLenses();
  }
}

function toView(last: LastCompare, maxRows: number): CompareResultView {
  const { outcome, plan, source, target } = last;
  return {
    keyColumns: plan.keys.map((k) => k.source),
    valueColumns: plan.values.map((v) => v.source),
    added: outcome.added.slice(0, DISPLAY_LIMIT),
    removed: outcome.removed.slice(0, DISPLAY_LIMIT),
    changed: outcome.changed.slice(0, DISPLAY_LIMIT),
    counts: {
      added: outcome.added.length,
      removed: outcome.removed.length,
      changed: outcome.changed.length,
      same: outcome.same,
      sourceRows: outcome.sourceRows,
      targetRows: outcome.targetRows,
      nullKeysSource: outcome.nullKeys.source,
      nullKeysTarget: outcome.nullKeys.target,
    },
    displayLimit: DISPLAY_LIMIT,
    truncatedNote: outcome.truncated
      ? `A table has more than ${maxRows.toLocaleString()} rows (dataStudio.compare.maxRows). Only rows up to the last compared key were compared; ` +
        'the counts and the sync script cover that part only. Raise the setting to compare more.'
      : null,
    syncBlockedReason: syncBlockedReason(source.config.dialect, target.config.dialect),
    durationMs: outcome.durationMs,
  };
}
