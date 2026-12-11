import * as vscode from 'vscode';
import { type ErdHostMessage, type ErdModel, type ErdTextFormat, type ErdWebviewMessage } from '../../shared/erdProtocol';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import { bindFeaturePanel, renderHtml, webviewOptions } from '../../webview/html';
import type { FeatureContext } from '../context';
import { decodePngDataUrl, safeFileName, validateSvg, type ExportExtension } from './exportFile';
import { pickTables } from './cardinality';
import { toMermaid } from './mermaid';
import { toPlantUml } from './plantuml';
import { LoadCancelled, loadErdModel } from './loader';
import type { ErdTarget } from './target';

const DEFAULT_MAX_TABLES = 300;

const FILTERS: Readonly<Record<ExportExtension, Record<string, string[]>>> = {
  svg: { 'SVG image': ['svg'] },
  png: { 'PNG image': ['png'] },
  mmd: { 'Mermaid diagram': ['mmd', 'md'] },
  puml: { 'PlantUML diagram': ['puml', 'plantuml'] },
};
const TEXT_FORMATS: Readonly<Record<ErdTextFormat, { readonly label: string; readonly extension: ExportExtension; readonly render: (model: ErdModel) => string }>> = {
  mermaid: { label: 'Mermaid', extension: 'mmd', render: toMermaid },
  plantuml: { label: 'PlantUML', extension: 'puml', render: toPlantUml },
};

function maxTables(): number {
  const value = vscode.workspace.getConfiguration('dataStudio').get<number>('erd.maxTables', DEFAULT_MAX_TABLES);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), 2000) : DEFAULT_MAX_TABLES;
}

/** One ER diagram tab. Each command run opens its own panel, so diagrams can be compared side by side. */
export class ErdPanel {
  private model: ErdModel | null = null;
  private readonly post: (message: ErdHostMessage) => void;
  private loading = false;

  static show(ctx: FeatureContext, target: ErdTarget): ErdPanel {
    const panel = vscode.window.createWebviewPanel('dataStudio.erd', target.title, vscode.ViewColumn.Active, webviewOptions(ctx.extensionUri));
    panel.iconPath = new vscode.ThemeIcon('type-hierarchy');
    return new ErdPanel(ctx, target, panel);
  }

  private constructor(
    private readonly ctx: FeatureContext,
    private readonly target: ErdTarget,
    panel: vscode.WebviewPanel,
  ) {
    panel.webview.html = renderHtml(panel.webview, ctx.extensionUri, 'erd');
    const binding = bindFeaturePanel<ErdWebviewMessage, ErdHostMessage>(panel, (message) => this.onMessage(message));
    this.post = binding.post;
    panel.onDidDispose(() => binding.disposable.dispose());
  }

  private async onMessage(message: ErdWebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        return this.model ? this.post({ type: 'erdModel', model: this.model }) : this.load();
      case 'reload':
        return this.load();
      case 'openTable':
        return this.openTable(message.tableId);
      case 'exportSvg':
        return this.exportSvg(message.svg, message.fileName);
      case 'exportPng':
        return this.exportPng(message.dataUrl, message.fileName);
      case 'exportText':
        return this.exportText(message.format, message.action, message.tableIds, message.fileName);
      default:
        return undefined;
    }
  }

  private async load(): Promise<void> {
    if (this.loading) {
      return;
    }
    this.loading = true;
    this.post({ type: 'erdLoading', title: this.target.title });
    try {
      this.model = await this.readModel();
      this.post({ type: 'erdModel', model: this.model });
      if (this.model.warnings.length) {
        void vscode.window.showWarningMessage(this.model.warnings[0]);
      }
    } catch (error) {
      const text = error instanceof LoadCancelled ? error.message : `Could not read the schema: ${errorMessage(error)}`;
      log.error('ER diagram failed to load', error);
      this.post({ type: 'erdError', error: text });
    } finally {
      this.loading = false;
    }
  }

  private async readModel(): Promise<ErdModel> {
    const adapter = await this.ctx.manager.adapter(this.target.connectionId, this.target.database);
    return vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Reading tables for the ER diagram', cancellable: true },
      async (progress, token) => {
        let last = 0;
        return loadErdModel(adapter, this.target.title, this.target.schemas, maxTables(), {
          isCancelled: () => token.isCancellationRequested,
          report: (done, total) => {
            const increment = (100 * done) / total - last;
            last += increment;
            progress.report({ increment, message: `${done} of ${total}` });
          },
        });
      },
    );
  }

  /** Opens a table from the diagram. The id must name a table this panel sent. */
  private async openTable(tableId: unknown): Promise<void> {
    const table = typeof tableId === 'string' ? this.model?.tables.find((t) => t.id === tableId) : undefined;
    if (!table) {
      return;
    }
    const scope = this.target.database ? { connectionId: this.target.connectionId, database: this.target.database } : { connectionId: this.target.connectionId };
    await vscode.commands.executeCommand('dataStudio.openTable', {
      type: 'table',
      scope,
      table: { schema: table.schema, name: table.name },
      kind: table.kind,
    });
  }

  private async exportSvg(svg: unknown, fileName: unknown): Promise<void> {
    const content = validateSvg(svg);
    if (!content) {
      this.post({ type: 'erdExported', path: null, error: 'The diagram could not be exported.' });
      return;
    }
    await this.save(Buffer.from(content, 'utf8'), fileName, 'svg');
  }

  private async exportPng(dataUrl: unknown, fileName: unknown): Promise<void> {
    const bytes = decodePngDataUrl(dataUrl);
    if (!bytes) {
      this.post({ type: 'erdExported', path: null, error: 'The diagram could not be rendered as PNG.' });
      return;
    }
    await this.save(bytes, fileName, 'png');
  }

  /** Mermaid or PlantUML of the tables the webview shows; ids that are not in the model are ignored. */
  private async exportText(format: unknown, action: unknown, tableIds: unknown, fileName: unknown): Promise<void> {
    const spec = format === 'mermaid' || format === 'plantuml' ? TEXT_FORMATS[format] : undefined;
    if (!this.model || !spec || (action !== 'save' && action !== 'copy')) {
      return;
    }
    const known = new Set(this.model.tables.map((t) => t.id));
    const ids = Array.isArray(tableIds) ? tableIds.filter((id): id is string => typeof id === 'string' && known.has(id)) : [];
    const text = spec.render(pickTables(this.model, ids));
    if (action === 'copy') {
      await vscode.env.clipboard.writeText(text);
      this.post({ type: 'erdExported', path: null, error: null, copied: spec.label });
      return;
    }
    await this.save(Buffer.from(text, 'utf8'), fileName, spec.extension);
  }

  private async save(content: Uint8Array, fileName: unknown, extension: ExportExtension): Promise<void> {
    const base = vscode.workspace.workspaceFolders?.[0]?.uri;
    const name = safeFileName(typeof fileName === 'string' ? fileName : 'er-diagram', extension);
    const uri = await vscode.window.showSaveDialog({
      defaultUri: base ? vscode.Uri.joinPath(base, name) : undefined,
      filters: FILTERS[extension],
      saveLabel: 'Export',
    });
    if (!uri) {
      this.post({ type: 'erdExported', path: null, error: null });
      return;
    }
    try {
      await vscode.workspace.fs.writeFile(uri, content);
      this.post({ type: 'erdExported', path: uri.fsPath, error: null });
    } catch (error) {
      log.error('ER diagram export failed', error);
      this.post({ type: 'erdExported', path: null, error: `Could not save the file: ${errorMessage(error)}` });
    }
  }
}
