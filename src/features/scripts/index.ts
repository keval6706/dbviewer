import type * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { ScriptController } from './scriptController';

export function registerScripts(ctx: FeatureContext): vscode.Disposable[] {
  const controller = new ScriptController(ctx);
  return [
    ctx.command('dataStudio.runSqlScript', (uri?: vscode.Uri) => controller.runFile(uri)),
    ctx.command('dataStudio.runSqlFolder', (uri?: vscode.Uri) => controller.runFolder(uri)),
    { dispose: () => controller.stop() },
  ];
}
