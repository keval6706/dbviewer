/** SQLite keeps each object's original CREATE statement in sqlite_master. */
import type { DatabaseAdapter } from '../../adapters/types';
import { catalogRows, field, text } from './rows';
import { commentBlock, joinStatements, qualify, terminate } from './sqlText';

type MasterType = 'table' | 'view' | 'index' | 'trigger';

export async function sqliteObjectSql(adapter: DatabaseAdapter, type: MasterType, name: string): Promise<string> {
  const [row] = await catalogRows(adapter, `SELECT sql FROM sqlite_master WHERE type = ? AND name = ?`, [type, name]);
  const sql = row ? field(row, 'sql') : null;
  if (sql === null) {
    // Automatic indexes (for PRIMARY KEY / UNIQUE) have no SQL of their own.
    throw new Error(row ? `${name} was created automatically by a constraint; see its table's CREATE statement.` : `${name} no longer exists. Refresh the Connections view.`);
  }
  return text(sql);
}

/** CREATE TABLE (constraints are inline in SQLite), then its indexes and triggers. */
export async function sqliteTableDdl(adapter: DatabaseAdapter, name: string): Promise<string> {
  const table = await sqliteObjectSql(adapter, 'table', name);
  const extras = await catalogRows(
    adapter,
    `SELECT sql FROM sqlite_master WHERE tbl_name = ? AND type IN ('index', 'trigger') AND sql IS NOT NULL ORDER BY type, name`,
    [name],
  );
  return joinStatements([table, ...extras.map((r) => text(field(r, 'sql')))]);
}

export async function sqliteViewDdl(adapter: DatabaseAdapter, name: string): Promise<string> {
  return joinStatements([await sqliteObjectSql(adapter, 'view', name)]);
}

/** SQLite cannot replace a view, so the script drops and recreates it. */
export function buildSqliteViewEditScript(name: string, create: string): string {
  const header = commentBlock([`Edit the view ${name}, then run this script.`, 'SQLite cannot replace a view in place, so it is dropped and created again.']);
  return `${header}\n\n${terminate(`DROP VIEW IF EXISTS ${qualify('sqlite', 'main', name)}`)}\n\n${terminate(create)}\n`;
}
