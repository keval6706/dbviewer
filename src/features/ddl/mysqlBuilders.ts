/** MySQL DDL text. Pure, unit-tested; src/features/ddl/mysqlDdl.ts reads the facts. */
import { quoteIdent } from '../../sql/dialect';
import { splitStatements } from '../../sql/splitStatements';
import { commentBlock, joinStatements, qualify, terminate } from './sqlText';

export interface MysqlIndexPart {
  /** Column name, or null for a functional key part. */
  readonly column: string | null;
  readonly expression: string | null;
  readonly subPart: number | null;
  readonly descending: boolean;
}

export interface MysqlIndexSpec {
  readonly schema: string;
  readonly table: string;
  readonly name: string;
  readonly unique: boolean;
  /** BTREE, HASH, FULLTEXT or SPATIAL, as information_schema reports it. */
  readonly type: string;
  readonly parts: readonly MysqlIndexPart[];
}

function renderPart(part: MysqlIndexPart): string {
  const base = part.column !== null ? quoteIdent('mysql', part.column) : `(${part.expression ?? ''})`;
  const prefix = part.column !== null && part.subPart !== null ? `(${part.subPart})` : '';
  return `${base}${prefix}${part.descending ? ' DESC' : ''}`;
}

export function buildMysqlIndex(spec: MysqlIndexSpec): string {
  const table = qualify('mysql', spec.schema, spec.table);
  const parts = spec.parts.map(renderPart).join(', ');
  if (spec.name === 'PRIMARY') {
    return joinStatements([`ALTER TABLE ${table} ADD PRIMARY KEY (${parts})`]);
  }
  const type = spec.type.toUpperCase();
  const kind = type === 'FULLTEXT' || type === 'SPATIAL' ? `${type} ` : spec.unique ? 'UNIQUE ' : '';
  const using = type === 'BTREE' || type === 'HASH' ? ` USING ${type}` : '';
  return joinStatements([`CREATE ${kind}INDEX ${quoteIdent('mysql', spec.name)} ON ${table} (${parts})${using}`]);
}

export interface MysqlForeignKeySpec {
  readonly schema: string;
  readonly table: string;
  readonly name: string;
  readonly columns: readonly string[];
  readonly refSchema: string;
  readonly refTable: string;
  readonly refColumns: readonly string[];
  readonly onUpdate: string;
  readonly onDelete: string;
}

const list = (names: readonly string[]) => names.map((n) => quoteIdent('mysql', n)).join(', ');

export function buildMysqlForeignKey(spec: MysqlForeignKeySpec): string {
  const actions = [
    spec.onDelete && spec.onDelete.toUpperCase() !== 'NO ACTION' ? ` ON DELETE ${spec.onDelete.toUpperCase()}` : '',
    spec.onUpdate && spec.onUpdate.toUpperCase() !== 'NO ACTION' ? ` ON UPDATE ${spec.onUpdate.toUpperCase()}` : '',
  ].join('');
  return joinStatements([
    `ALTER TABLE ${qualify('mysql', spec.schema, spec.table)} ADD CONSTRAINT ${quoteIdent('mysql', spec.name)} ` +
      `FOREIGN KEY (${list(spec.columns)}) REFERENCES ${qualify('mysql', spec.refSchema, spec.refTable)} (${list(spec.refColumns)})${actions}`,
  ]);
}

export function buildMysqlCheck(schema: string, table: string, name: string, definition: string): string {
  return joinStatements([`ALTER TABLE ${qualify('mysql', schema, table)} ADD CONSTRAINT ${quoteIdent('mysql', name)} ${definition}`]);
}

/** SHOW CREATE VIEW text with CREATE turned into CREATE OR REPLACE. */
export function mysqlViewOrReplace(createView: string): string {
  return terminate(createView.trim().replace(/^CREATE\s+(OR\s+REPLACE\s+)?/i, 'CREATE OR REPLACE '));
}

/** True when a routine body has semicolons of its own (BEGIN … END), so a script runner would split it. */
export function hasInnerStatements(createRoutine: string): boolean {
  return splitStatements(createRoutine.trim().replace(/;+\s*$/, ''), true).length > 1;
}

/**
 * "Edit Definition" script for a MySQL view or routine. MySQL has CREATE OR REPLACE for views only,
 * so a function or procedure is dropped and created again.
 */
export function buildMysqlEditScript(kind: 'view' | 'function' | 'procedure', schema: string, name: string, create: string): string {
  const qualified = qualify('mysql', schema, name);
  if (kind === 'view') {
    return `${commentBlock([`Edit the view ${qualified}, then run this script.`])}\n\n${mysqlViewOrReplace(create)}\n`;
  }
  const keyword = kind === 'function' ? 'FUNCTION' : 'PROCEDURE';
  const header = [
    `Edit the ${kind} ${qualified}, then run this script.`,
    `MySQL has no CREATE OR REPLACE ${keyword}, so the script drops the ${kind} and creates it again.`,
    `Between the two statements it does not exist, and privileges granted on it are dropped with it.`,
    `The DEFINER clause needs the SET_USER_ID (or SUPER) privilege when it names another account.`,
  ];
  if (hasInnerStatements(create)) {
    header.push(
      '',
      'This body has statements of its own (BEGIN … END). Data Studio splits scripts on semicolons,',
      'so run this script from the mysql command-line client (using DELIMITER), or keep the body to one statement.',
    );
  }
  return `${commentBlock(header)}\n\n${terminate(`DROP ${keyword} IF EXISTS ${qualified}`)}\n\n${terminate(create)}\n`;
}
