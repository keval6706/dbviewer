import type * as vscode from 'vscode';
import type { FeatureContext } from '../context';
import { registerFormatting } from '../formatting';
import { registerParameters } from '../parameters';
import { registerScripts } from '../scripts';

/** The "query" features: SQL formatting, `:name` parameters and running .sql scripts. */
export function register(ctx: FeatureContext): vscode.Disposable[] {
  return [...registerFormatting(ctx), ...registerParameters(ctx), ...registerScripts(ctx)];
}
