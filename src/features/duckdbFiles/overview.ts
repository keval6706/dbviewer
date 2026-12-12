import type * as vscode from 'vscode';
import { viewNameFor } from '../../adapters/duckdb/dataFile';
import type { DatabaseAdapter } from '../../adapters/types';
import { EngineLoadError, getDuckDB, getInstalledDuckDB, onDuckDBLoaded } from '../../duckdb/engine';
import type { FileOverviewWebviewMessage, Loadable, ParquetColumn } from '../../shared/fileOverviewProtocol';
import { errorMessage, isEngineDeclined } from '../../util/errors';
import { log } from '../../util/log';
import type { FeatureContext } from '../context';
import type { OpenFailure } from '../openedFiles/errors';
import { FileOverview } from '../openedFiles/fileOverview';
import { listObjects, scalarText } from '../openedFiles/objects';
import { exportFileView } from './actions';
import { engineOffer, installNotice } from './engineOffer';
import { describeDuckDbFileError } from './errors';
import { otherEditorFor, problemMessage } from './fileCheck';
import { readPreview, readSchema, readStats, readSummary } from './parquetMetadata';
import { probeFile, type FileProbe } from './probe';

/** One custom-editor tab showing a Parquet file or a DuckDB database. */
export class DuckDbFileOverview extends FileOverview {
  private readonly stopWaiting: () => void;

  constructor(ctx: FeatureContext, panel: vscode.WebviewPanel, uri: vscode.Uri) {
    super(ctx, panel, uri, 'duckdb');
    // Installed from another tab, a query or the Command Palette: go on here too.
    this.stopWaiting = onDuckDBLoaded(() => {
      if (this.state.phase === 'engineMissing') void this.load();
    });
  }

  protected override dispose(): void {
    super.dispose();
    this.stopWaiting();
  }

  protected async loadFile(current: () => boolean): Promise<void> {
    const { fileName } = this;
    const { check, file } = await probeFile(this.uri.fsPath);
    if (!current()) return;
    if (check.kind === 'problem') {
      this.show({ phase: 'notDatabase', fileName, message: problemMessage(check.problem), other: otherEditorFor(check.problem) });
      return;
    }
    if (!(await this.engineReady(current))) return;
    const adapter = await this.connect(file);
    if (!current()) return;
    await (check.kind === 'parquet' ? this.showParquet(adapter, file, current) : this.showDatabase(adapter, file, current));
  }

  protected describe(error: unknown): OpenFailure {
    return describeDuckDbFileError(error);
  }

  /** Loads the engine if it is there. Otherwise shows the offer to download it: clicking a file must not ask questions. */
  private async engineReady(current: () => boolean): Promise<boolean> {
    let loadError: EngineLoadError | undefined;
    try {
      if (await getInstalledDuckDB()) return current();
    } catch (error) {
      if (!(error instanceof EngineLoadError)) throw error;
      loadError = error;
      log.error('DuckDB could not be loaded', error);
    }
    if (current()) this.show({ phase: 'engineMissing', fileName: this.fileName, offer: engineOffer(loadError), busy: false });
    return false;
  }

  /** The page's button: asks and downloads as for any other use of DuckDB. Once loaded, onDuckDBLoaded reloads the page. */
  private async installEngine(): Promise<void> {
    const before = this.state;
    if (before.phase !== 'engineMissing' || before.busy) return;
    const { notice: _, ...offer } = before;
    this.show({ ...offer, busy: true });
    try {
      await getDuckDB();
      // In case it was loaded before this page started to listen.
      if (this.state.phase === 'engineMissing') await this.load();
    } catch (error) {
      if (!isEngineDeclined(error)) log.warn(`Installing DuckDB failed: ${errorMessage(error)}`);
      if (this.state.phase === 'engineMissing') this.show({ ...offer, busy: false, notice: installNotice(error) });
    }
  }

  private async showDatabase(adapter: DatabaseAdapter, file: FileProbe['file'], current: () => boolean): Promise<void> {
    const objects = await listObjects(adapter, await adapter.listSchemas());
    const details = this.details(file.sizeBytes, await this.engineName(adapter));
    if (current()) await this.showObjects(adapter, details, objects, current);
  }

  /** Shows the facts first; the figures per column and the first rows follow when they are ready. */
  private async showParquet(adapter: DatabaseAdapter, file: FileProbe['file'], current: () => boolean): Promise<void> {
    const path = this.uri.fsPath;
    const summary = await readSummary(adapter, path);
    const schema = await readSchema(adapter, path);
    const details = this.details(file.sizeBytes, await this.engineName(adapter));
    if (!current()) return;
    const columns = schema.map(({ name, type, nullable }): ParquetColumn => ({ name, type, nullable }));
    this.show({ phase: 'parquet', file: details, summary, columns, stats: { status: 'loading' }, preview: { status: 'loading' } });

    const preview = await loadable(readPreview(adapter, this.viewName(), schema));
    if (!current() || this.state.phase !== 'parquet') return;
    this.show({ ...this.state, preview });
    const stats = await loadable(readStats(adapter, path, schema));
    if (!current() || this.state.phase !== 'parquet') return;
    this.show({ ...this.state, stats });
  }

  private async engineName(adapter: DatabaseAdapter): Promise<string> {
    return `DuckDB ${(await scalarText(adapter, 'SELECT version()')).replace(/^v/, '')}`;
  }

  /** The view is named after the connection's path, which can be a link with another name. */
  private viewName(): string {
    return viewNameFor(this.ctx.manager.config(this.connectionId ?? '').filePath);
  }

  protected async actOther(message: FileOverviewWebviewMessage): Promise<void> {
    if (message.type === 'installEngine') return this.installEngine();
    const { connectionId } = this;
    if (!connectionId || this.state.phase !== 'parquet') return;
    const view = { schema: 'main', name: this.viewName(), kind: 'view' } as const;
    switch (message.type) {
      case 'openObject':
        return this.openTable(connectionId, view);
      case 'newQuery':
        return this.newQuery(connectionId, view);
      case 'exportData':
        return exportFileView(this.ctx, connectionId, view.name);
      case 'showInConnections':
        return this.ctx.revealConnection(connectionId);
      default:
        return;
    }
  }
}

async function loadable<T>(value: Promise<T>): Promise<Loadable<T>> {
  return value.then(
    (done): Loadable<T> => ({ status: 'done', value: done }),
    (error: unknown): Loadable<T> => ({ status: 'failed', message: errorMessage(error) }),
  );
}
