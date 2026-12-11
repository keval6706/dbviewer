import * as vscode from 'vscode';
import type { CompletionCatalog } from './catalog';
import { joinConditions, joinTableSuggestions } from './joinConditions';
import { afterJoinKeyword, joinOnAt, starAt, type StarTarget } from './sqlCaret';
import { insideStringOrComment } from './sqlLexer';
import { parseScope, type SqlScope } from './sqlScope';
import { expandStar } from './starExpansion';

/** The statement around the caret: its text, where it starts in the document, and the caret inside it. */
export interface StatementAtCaret {
  readonly text: string;
  readonly start: number;
  readonly caret: number;
}

export const EXPAND_STAR_LABEL = 'Expand * into columns';

/** Text replacing a select-list star, or null when it cannot be expanded (unknown tables, subqueries, CTEs). */
export async function starReplacement(catalog: CompletionCatalog, target: StarTarget): Promise<string | null> {
  if (target.refs.length === 0) return null;
  const sources = await catalog.starSources(target.queryRefs);
  return expandStar(catalog.scope.dialect, sources, target.qualifier === null ? null : target.refs[0]);
}

function rangeOf(document: vscode.TextDocument, statement: StatementAtCaret, start: number, end: number): vscode.Range {
  return new vscode.Range(document.positionAt(statement.start + start), document.positionAt(statement.start + end));
}

async function starItem(
  document: vscode.TextDocument,
  statement: StatementAtCaret,
  catalog: CompletionCatalog,
  target: StarTarget,
): Promise<vscode.CompletionItem[]> {
  const text = await starReplacement(catalog, target);
  if (text === null) return [];
  const item = new vscode.CompletionItem(EXPAND_STAR_LABEL, vscode.CompletionItemKind.Snippet);
  item.insertText = text;
  item.range = rangeOf(document, statement, target.start, target.end);
  // The range covers `*` (or `t.*`), so filter on that text or the item would be hidden.
  item.filterText = statement.text.slice(target.start, target.end);
  item.detail = text;
  item.sortText = '00';
  item.preselect = true;
  return [item];
}

async function joinOnItems(scope: SqlScope, caret: number, catalog: CompletionCatalog): Promise<vscode.CompletionItem[] | null> {
  const context = joinOnAt(scope, caret);
  if (!context) return null;
  const edges = await catalog.edges([context.joined, ...context.others], false);
  return joinConditions(catalog.scope.dialect, context.joined, context.others, edges, catalog.scope.defaultSchema).map((condition, i) => {
    const item = new vscode.CompletionItem(condition.text, vscode.CompletionItemKind.Reference);
    item.detail = `foreign key ${condition.fk}`;
    item.sortText = `00_${String(i).padStart(3, '0')}`;
    item.preselect = i === 0;
    return item;
  });
}

async function joinTableItems(scope: SqlScope, caret: number, catalog: CompletionCatalog): Promise<vscode.CompletionItem[] | null> {
  const existing = afterJoinKeyword(scope, caret);
  if (!existing || existing.length === 0) return null;
  const edges = await catalog.edges(existing, true);
  return joinTableSuggestions(catalog.scope.dialect, existing, edges, catalog.scope.defaultSchema).map((s, i) => {
    const item = new vscode.CompletionItem({ label: s.table, description: `${s.alias} ON ${s.condition}` }, vscode.CompletionItemKind.Reference);
    item.insertText = new vscode.SnippetString().appendText(s.insertText).appendTabstop(0);
    item.filterText = s.table;
    item.detail = `join by foreign key ${s.fk}`;
    item.sortText = `00_${String(i).padStart(3, '0')}`;
    return item;
  });
}

export interface SmartResult {
  readonly items: vscode.CompletionItem[];
  /** True when these items replace the usual suggestions (star expansion, or inside a string or comment). */
  readonly exclusive: boolean;
}

/** Star expansion, FK join conditions and FK join tables for the caret; empty when none applies. */
export async function smartCompletions(
  document: vscode.TextDocument,
  statement: StatementAtCaret,
  catalog: CompletionCatalog,
): Promise<SmartResult> {
  if (insideStringOrComment(statement.text, statement.caret, catalog.scope.dialect)) {
    return { items: [], exclusive: true };
  }
  const scope = parseScope(statement.text, catalog.scope.dialect);
  const star = starAt(scope, statement.caret, 'after');
  if (star) {
    return { items: await starItem(document, statement, catalog, star), exclusive: true };
  }
  const items = (await joinOnItems(scope, statement.caret, catalog)) ?? (await joinTableItems(scope, statement.caret, catalog)) ?? [];
  return { items, exclusive: false };
}
