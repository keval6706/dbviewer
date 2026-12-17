/**
 * Which statements a Run executes, where each one sits in the document and what its result tab is
 * called. Pure (no vscode import) so the planning can be tested against real databases.
 */
import { splitStatements, statementAt, type StatementSpan } from '../sql/splitStatements';
import { statementTitle } from './statementTitle';
import { usesMysqlSyntax, type SqlSyntax } from '../sql/sqlLexer';

/** One statement of a run: its text, its offset in the document, and its `-- title:` name. */
export interface PlannedStatement {
  readonly sql: string;
  /** Offset of the statement's first character in the document; undefined when unknown. */
  readonly offset: number | undefined;
  readonly title: string | undefined;
}

/** What to run, in document offsets. */
export type RunTarget =
  /** The whole document, split into statements. */
  | { readonly kind: 'all' }
  /** The selected text, split into statements. */
  | { readonly kind: 'selection'; readonly start: number; readonly end: number }
  /** The one statement the cursor is in, as the splitter found it in the whole document. */
  | { readonly kind: 'cursor'; readonly offset: number }
  /** One statement at this range, e.g. from a Run code lens; not split again. */
  | { readonly kind: 'range'; readonly start: number; readonly end: number }
  /** Exactly these statements again, e.g. when auto-refresh repeats the last run. */
  | { readonly kind: 'statements'; readonly statements: readonly PlannedStatement[] };

/** How much text before a statement is searched for a `-- title:` comment. */
const TITLE_LOOKBEHIND = 2000;

/** `DELIMITER xx` lines are not SQL; a `-- title:` comment above one still names the statement below it. */
const DELIMITER_LINE = /^[ \t]*delimiter[ \t]+\S+[ \t]*(?:(?:--[ \t]|#)[^\n]*)?(?:\r?\n|$)/gim;

function titleOf(documentText: string, sql: string, offset: number, syntax: SqlSyntax): string | undefined {
  const preceding = documentText.slice(Math.max(0, offset - TITLE_LOOKBEHIND), offset);
  return statementTitle(sql, usesMysqlSyntax(syntax) ? preceding.replace(DELIMITER_LINE, '') : preceding);
}

function planned(documentText: string, span: StatementSpan, base: number, syntax: SqlSyntax): PlannedStatement {
  const offset = base + span.start;
  return { sql: span.text, offset, title: titleOf(documentText, span.text, offset, syntax) };
}

/** Where a statement of an earlier run is now: the same place if the text there is unchanged, else its first occurrence. */
function relocate(documentText: string, statement: PlannedStatement): PlannedStatement {
  if (statement.offset !== undefined && documentText.startsWith(statement.sql, statement.offset)) {
    return statement;
  }
  const at = documentText.indexOf(statement.sql);
  return { ...statement, offset: at >= 0 ? at : undefined };
}

/**
 * The statements to run, each with its document offset (so server error positions map to a line
 * and column) and its tab title. A cursor or range target is one statement exactly as the splitter
 * found it in the whole document, so a routine body or a DELIMITER block is never split again.
 */
export function planRun(documentText: string, target: RunTarget, syntax: SqlSyntax): PlannedStatement[] {
  switch (target.kind) {
    case 'all':
      return splitStatements(documentText, syntax).map((span) => planned(documentText, span, 0, syntax));
    case 'selection':
      return splitStatements(documentText.slice(target.start, target.end), syntax).map((span) => planned(documentText, span, target.start, syntax));
    case 'cursor': {
      const span = statementAt(splitStatements(documentText, syntax), target.offset);
      return span ? [planned(documentText, span, 0, syntax)] : [];
    }
    case 'range': {
      const raw = documentText.slice(target.start, target.end);
      const sql = raw.trim();
      if (!sql) return [];
      const start = raw.length - raw.trimStart().length;
      const span: StatementSpan = { text: sql, start, end: start + sql.length };
      return [planned(documentText, span, target.start, syntax)];
    }
    case 'statements':
      return target.statements.map((statement) => relocate(documentText, statement));
  }
}
