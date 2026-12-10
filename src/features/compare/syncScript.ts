/**
 * Builds a script of DELETE, UPDATE and INSERT statements that makes the target table equal to the
 * source for the compared rows and columns. Pure. The script is opened for review, never run here.
 */
import type { Dialect, TableRef } from '../../shared/types';
import { qualifiedName, quoteIdent } from '../../sql/dialect';
import { sqlLiteral } from './literal';
import type { ChangedRow, DiffResult, Row } from './merge';
import type { ComparePlan } from './plan';
import type { ValueKind } from './values';

export const INSERT_BATCH = 100;

export interface SyncScriptInput {
  readonly dialect: Dialect;
  readonly target: TableRef;
  readonly plan: ComparePlan;
  readonly diff: Pick<DiffResult, 'added' | 'removed' | 'changed' | 'truncated'>;
  readonly sourceLabel: string;
  readonly targetLabel: string;
  /** Added to the header; defaults to now. */
  readonly generatedAt?: Date;
}

/** Comment text on one line, so a table name with a newline cannot end the comment. */
function oneLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ');
}

function keyCondition(input: SyncScriptInput, row: Row): string {
  return input.plan.keys
    .map((key, i) => {
      const value = row[i];
      const column = quoteIdent(input.dialect, key.target);
      // Keys with NULL are skipped while comparing, but stay correct here if one slips through.
      return value === null ? `${column} IS NULL` : `${column} = ${sqlLiteral(input.dialect, value, key.kind === 'numeric' ? 'numeric' : 'text')}`;
    })
    .join(' AND ');
}

function deleteStatement(input: SyncScriptInput, row: Row): string {
  return `DELETE FROM ${qualifiedName(input.dialect, input.target)} WHERE ${keyCondition(input, row)};`;
}

function updateStatement(input: SyncScriptInput, change: ChangedRow): string {
  const offset = input.plan.keys.length;
  const set = change.changed
    .map((i) => {
      const column = input.plan.values[i];
      return `${quoteIdent(input.dialect, column.target)} = ${sqlLiteral(input.dialect, change.source[offset + i], column.targetKind)}`;
    })
    .join(', ');
  return `UPDATE ${qualifiedName(input.dialect, input.target)} SET ${set} WHERE ${keyCondition(input, change.target)};`;
}

function insertStatements(input: SyncScriptInput, rows: readonly Row[]): string[] {
  const { dialect, plan } = input;
  const columns = [...plan.keys.map((k) => k.target), ...plan.values.map((v) => v.target)];
  const kinds: ValueKind[] = [...plan.keys.map((k): ValueKind => (k.kind === 'numeric' ? 'numeric' : 'text')), ...plan.values.map((v) => v.targetKind)];
  const head = `INSERT INTO ${qualifiedName(dialect, input.target)} (${columns.map((c) => quoteIdent(dialect, c)).join(', ')}) VALUES`;
  const statements: string[] = [];
  for (let start = 0; start < rows.length; start += INSERT_BATCH) {
    const tuples = rows
      .slice(start, start + INSERT_BATCH)
      .map((row) => `  (${columns.map((_, i) => sqlLiteral(dialect, row[i] ?? null, kinds[i])).join(', ')})`);
    statements.push(`${head}\n${tuples.join(',\n')};`);
  }
  return statements;
}

function header(input: SyncScriptInput): string[] {
  const { diff } = input;
  const lines = [
    `-- Data Studio sync script, generated ${(input.generatedAt ?? new Date()).toISOString()}`,
    `-- Makes ${oneLine(input.targetLabel)} (target) match ${oneLine(input.sourceLabel)} (source).`,
    `-- ${diff.removed.length} DELETE, ${diff.changed.length} UPDATE, ${diff.added.length} INSERT row(s).`,
    `-- Only the compared columns are written: ${input.plan.values.map((v) => oneLine(v.target)).join(', ') || '(keys only)'}.`,
    '-- Review it before running. Running it applies the connection\'s read-only and production checks.',
    '-- Tip: use Manual commit mode for this editor to run it as one transaction.',
  ];
  if (diff.truncated) {
    lines.push('-- WARNING: the compare stopped at the row limit, so this script covers only part of the table.');
  }
  return lines;
}

export function buildSyncScript(input: SyncScriptInput): string {
  const { diff } = input;
  if (diff.added.length + diff.removed.length + diff.changed.length === 0) {
    return [...header(input), '', '-- The tables already match; there is nothing to do.', ''].join('\n');
  }
  const sections: string[][] = [header(input)];
  // Deletes first, so inserts never collide with rows about to be removed.
  if (diff.removed.length) sections.push(['-- Rows only in the target', ...diff.removed.map((r) => deleteStatement(input, r))]);
  if (diff.changed.length) sections.push(['-- Rows that differ', ...diff.changed.map((c) => updateStatement(input, c))]);
  if (diff.added.length) sections.push(['-- Rows only in the source', ...insertStatements(input, diff.added)]);
  return `${sections.map((s) => s.join('\n')).join('\n\n')}\n`;
}

/** Why a sync script cannot be made between these two connections, or null when it can. */
export function syncBlockedReason(sourceDialect: Dialect, targetDialect: Dialect): string | null {
  return sourceDialect === targetDialect
    ? null
    : 'Sync scripts need both tables on the same kind of database. Differences between a ' +
        `${sourceDialect} and a ${targetDialect} table can be viewed but not synced.`;
}
