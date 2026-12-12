import * as vscode from 'vscode';
import { setExtensionDirectory } from '../../adapters/duckdb/instances';
import { isDuckDBLoaded, setEngineLocator } from '../../duckdb/engine';
import { EngineDeclinedError } from '../../duckdb/install/errors';
import { createInstaller, type EngineInstaller } from '../../duckdb/install/installer';
import { engineRelease, megabytes } from '../../duckdb/install/release';
import { testEnginePath } from '../../duckdb/install/testEngine';
import { vscodeInstallerUi } from '../../duckdb/install/ui';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import type { FeatureContext } from '../context';

/** Set when files of a removed engine were in use, so the next activation deletes them. */
const CLEANUP_KEY = 'dataStudio.duckdb.cleanupPending';

async function install(installer: EngineInstaller): Promise<void> {
  if (await installer.installed()) {
    void vscode.window.showInformationMessage(`DuckDB ${engineRelease().version} is already installed.`);
    return;
  }
  try {
    await installer.locate();
  } catch (error) {
    if (error instanceof EngineDeclinedError) return;
    throw error;
  }
  void vscode.window.showInformationMessage(`DuckDB ${engineRelease().version} is installed.`);
}

async function remove(installer: EngineInstaller): Promise<void> {
  const bytes = await installer.usage();
  if (bytes === 0) {
    void vscode.window.showInformationMessage('DuckDB is not installed, so there is nothing to remove.');
    return;
  }
  const answer = await vscode.window.showWarningMessage(
    `Remove the DuckDB engine (${megabytes(bytes)})?`,
    { modal: true, detail: 'Your connections and Parquet files are not touched. Data Studio asks to download DuckDB again the next time it is needed.' },
    'Remove',
  );
  if (answer !== 'Remove') return;
  const outcome = await installer.remove();
  log.info(`DuckDB engine removed (${outcome})`);
  if (outcome === 'later') {
    void vscode.window.showInformationMessage('DuckDB is in use, so its files will be removed after you restart VS Code.');
    return;
  }
  const still = isDuckDBLoaded() ? ' This window can keep using it until it is reloaded.' : '';
  void vscode.window.showInformationMessage(`Removed the DuckDB engine (${megabytes(bytes)}).${still}`);
}

/** Downloads DuckDB's engine the first time it is needed, with the user's consent; see src/duckdb/install. */
export function register(ctx: FeatureContext): vscode.Disposable[] {
  const { context } = ctx;
  // Extensions the user installs with INSTALL go here, not to ~/.duckdb. Beside the engine's folder, whose cleanup they must survive.
  setExtensionDirectory(vscode.Uri.joinPath(context.globalStorageUri, 'duckdb-extensions').fsPath);
  const installer = createInstaller({
    root: vscode.Uri.joinPath(context.globalStorageUri, 'duckdb').fsPath,
    release: engineRelease,
    ui: vscodeInstallerUi,
    cleanup: {
      get: () => context.globalState.get<boolean>(CLEANUP_KEY, false),
      set: async (pending) => {
        if (pending !== context.globalState.get<boolean>(CLEANUP_KEY, false)) {
          await context.globalState.update(CLEANUP_KEY, pending || undefined);
        }
      },
    },
  });

  // Read on every use, so a test can also see what happens without an engine.
  const testEngine = (): string | undefined => testEnginePath(context.extensionMode === vscode.ExtensionMode.Test, process.env);
  setEngineLocator(
    async () => testEngine() ?? installer.locate(),
    (error) => {
      log.error('DuckDB could not be loaded', error);
      return installer.reinstall(error.reason);
    },
    async () => testEngine() ?? installer.installed(),
  );
  // Does nothing unless an earlier removal had to leave files behind.
  void installer.finishCleanup().catch((error: unknown) => log.warn(`Could not remove old DuckDB files: ${errorMessage(error)}`));

  return [
    ctx.command('dataStudio.installDuckDB', () => install(installer)),
    ctx.command('dataStudio.removeDuckDB', () => remove(installer)),
    new vscode.Disposable(() => setEngineLocator(undefined)),
  ];
}
