import type * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { createParameterPrompt } from './promptParameters';

/** Turns on `:name`, `$1` and `?` query parameters in the query runner, remembering values per workspace. */
export function registerParameters(ctx: FeatureContext): vscode.Disposable[] {
  ctx.runner.setParameterPrompt(createParameterPrompt(ctx.context.workspaceState));
  return [{ dispose: () => ctx.runner.setParameterPrompt(undefined) }];
}
