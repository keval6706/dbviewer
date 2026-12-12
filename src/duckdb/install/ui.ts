import * as vscode from 'vscode';
import { EngineDeclinedError } from './errors';
import type { InstallChoice, InstallerUi } from './installer';
import { FROM_FILE, installQuestion } from './question';
import { archiveName, type EngineRelease } from './release';

async function ask(release: EngineRelease, loadError?: string): Promise<InstallChoice | undefined> {
  const { message, detail, downloadLabel } = installQuestion(release, loadError);
  const show = loadError === undefined ? vscode.window.showInformationMessage : vscode.window.showWarningMessage;
  const choice = await show(message, { modal: true, detail }, downloadLabel, FROM_FILE);
  if (choice === downloadLabel) return 'download';
  return choice === FROM_FILE ? 'file' : undefined;
}

async function pickArchive(release: EngineRelease): Promise<string | undefined> {
  const [file] =
    (await vscode.window.showOpenDialog({
      title: `Choose ${archiveName(release)}`,
      openLabel: 'Install',
      filters: { 'npm package': ['tgz'] },
    })) ?? [];
  return file?.fsPath;
}

async function withProgress<T>(task: (report: (message: string) => void, signal: AbortSignal) => Promise<T>): Promise<T> {
  return vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'Installing DuckDB', cancellable: true },
    async (progress, token) => {
      const controller = new AbortController();
      const cancel = token.onCancellationRequested(() =>
        controller.abort(new EngineDeclinedError('The DuckDB download was cancelled.')),
      );
      try {
        return await task((message) => progress.report({ message }), controller.signal);
      } finally {
        cancel.dispose();
      }
    },
  );
}

export const vscodeInstallerUi: InstallerUi = { ask, pickArchive, withProgress };
