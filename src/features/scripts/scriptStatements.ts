/**
 * Turns script files into the statement list the panel shows. Pure, for unit tests.
 */
import type { ScriptStatement } from '../../shared/scriptsProtocol';
import { splitStatements } from '../../sql/splitStatements';
import type { SqlSyntax } from '../../sql/sqlLexer';

export interface ScriptFile {
  /** File name shown in the panel. */
  readonly name: string;
  readonly text: string;
}

/** Where each statement came from, so the panel can jump back to it. */
export interface StatementSource {
  readonly fileIndex: number;
  readonly offset: number;
}

/** 1-based line number of an offset. */
export function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

/** Splits every file into statements, in file order, all pending. */
export function buildStatements(
  files: readonly ScriptFile[],
  syntax: SqlSyntax,
): { readonly statements: ScriptStatement[]; readonly sources: StatementSource[] } {
  const statements: ScriptStatement[] = [];
  const sources: StatementSource[] = [];
  files.forEach((file, fileIndex) => {
    for (const span of splitStatements(file.text, syntax)) {
      statements.push({
        index: statements.length,
        file: file.name,
        line: lineAt(file.text, span.start),
        sql: span.text,
        status: 'pending',
        affectedRows: null,
        rowCount: null,
        durationMs: null,
        error: null,
      });
      sources.push({ fileIndex, offset: span.start });
    }
  });
  return { statements, sources };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** `.sql` file names in run order: by name, with numbers compared by value (2 before 10). */
export function sortScriptFileNames(names: readonly string[]): string[] {
  return names.filter((name) => name.toLowerCase().endsWith('.sql')).sort((a, b) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0));
}
