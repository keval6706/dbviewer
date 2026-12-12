import type * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { FileOverview } from '../openedFiles/fileOverview';
import { listObjects, scalarText } from '../openedFiles/objects';
import { describeOpenError, type OpenFailure } from './errors';
import { notDatabaseMessage } from './fileCheck';
import { probeFile } from './probe';

/** One custom-editor tab showing a SQLite file: its details and tables, with shortcuts to work on them. */
export class SqliteFileOverview extends FileOverview {
  constructor(ctx: FeatureContext, panel: vscode.WebviewPanel, uri: vscode.Uri) {
    super(ctx, panel, uri, 'sqlite');
  }

  protected async loadFile(current: () => boolean): Promise<void> {
    const { fileName } = this;
    const probe = await probeFile(this.uri.fsPath);
    if (!current()) return;
    if (probe.kind !== 'sqlite') {
      this.show({ phase: 'notDatabase', fileName, message: notDatabaseMessage(probe.kind), ...(probe.kind === 'duckdb' ? { other: 'duckdb' } : {}) });
      return;
    }
    const adapter = await this.connect({ sizeBytes: probe.sizeBytes, contentKey: String(probe.mtimeMs) });
    if (!current()) return;
    const objects = await listObjects(adapter, ['main']);
    const version = probe.header?.sqliteVersion || (await scalarText(adapter, 'SELECT sqlite_version()'));
    if (!current()) return;
    await this.showObjects(adapter, this.details(probe.sizeBytes, `SQLite ${version || 'version unknown'}`), objects, current);
  }

  protected describe(error: unknown): OpenFailure {
    return describeOpenError(error);
  }

  /** SQLite files have no other actions. */
  protected async actOther(): Promise<void> {}
}
