import { readFile, stat, writeFile, rename } from 'node:fs/promises';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import type { CellValue, ColumnInfo, QueryResult, SqlStatement, TableRef } from '../shared/types';
import type { DatabaseAdapter, QueryOptions, TableInfo } from './types';
import { toCellRow } from './values';
import { rowMissingError } from '../sql/dialect';

export interface SqliteOptions {
  readonly filePath: string;
  /** Absolute path to sql-wasm.wasm. */
  readonly wasmPath: string;
}

/** Statements that may be pure reads. Anything else is always written back to disk. */
const MAYBE_READ_ONLY = /^\s*(select|with|pragma|explain|values)\b/i;

/**
 * SQLite through sql.js (WebAssembly), so the extension needs no native build.
 * The whole file is loaded into memory; changes are written back after each modifying statement.
 */
export class SqliteAdapter implements DatabaseAdapter {
  readonly dialect = 'sqlite' as const;
  private db: Database | undefined;
  private loadedMtimeMs = 0;
  private sql: Awaited<ReturnType<typeof initSqlJs>> | undefined;

  constructor(private readonly options: SqliteOptions) {}

  /** Opens an existing file. A missing path is an error, so a typo never creates a stray empty database. */
  async connect(): Promise<void> {
    this.sql = await initSqlJs({ locateFile: () => this.options.wasmPath });
    const info = await stat(this.options.filePath).catch(() => undefined);
    if (!info) {
      throw new Error(`SQLite file not found: ${this.options.filePath}`);
    }
    if (!info.isFile()) {
      throw new Error(`Not a file: ${this.options.filePath}`);
    }
    await this.load();
  }

  isAlive(): boolean {
    return this.db !== undefined;
  }

  async close(): Promise<void> {
    this.db?.close();
    this.db = undefined;
  }

  async listSchemas(): Promise<string[]> {
    return ['main'];
  }

  async listTables(): Promise<TableInfo[]> {
    const result = this.run(
      "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
      [],
    );
    return result.rows.map(([name, type]) => ({
      schema: 'main',
      name: String(name),
      kind: type === 'view' ? 'view' : 'table',
    }));
  }

  async listColumns(table: TableRef): Promise<ColumnInfo[]> {
    const result = this.run('SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_info(?)', [table.name]);
    return result.rows.map(([name, type, notNull, dflt, pk]) => ({
      name: String(name),
      dataType: String(type ?? ''),
      nullable: Number(notNull) === 0,
      isPrimaryKey: Number(pk) > 0,
      defaultValue: dflt === null ? null : String(dflt),
    }));
  }

  async query(sql: string, params: readonly CellValue[], options: QueryOptions): Promise<QueryResult> {
    const started = performance.now();
    const before = this.changeMarker();
    const { columns, rows, truncated } = this.run(sql, params, options.maxRows);
    const affectedRows = columns.length === 0 ? this.database().getRowsModified() : null;
    if (!MAYBE_READ_ONLY.test(sql) || this.changeMarker() !== before) {
      await this.persistOrReload();
    }
    return {
      sql,
      columns,
      rows,
      affectedRows,
      truncated,
      durationMs: performance.now() - started,
    };
  }

  async executeInTransaction(statements: readonly SqlStatement[]): Promise<number> {
    const db = this.database();
    db.exec('BEGIN');
    let affected = 0;
    try {
      for (const statement of statements) {
        this.run(statement.sql, statement.params);
        const rows = db.getRowsModified();
        if (statement.mustAffectRow && rows === 0) {
          throw rowMissingError();
        }
        affected += rows;
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    await this.persistOrReload();
    return affected;
  }

  /** Reads the file into memory and checks it really is a SQLite database. */
  private async load(): Promise<void> {
    if (!this.sql) {
      throw new Error('SQLite engine is not initialised');
    }
    const info = await stat(this.options.filePath);
    const db = new this.sql.Database(await readFile(this.options.filePath));
    try {
      db.exec('SELECT count(*) FROM sqlite_master');
      db.exec('PRAGMA foreign_keys = ON');
    } catch (error) {
      db.close();
      throw new Error(`${this.options.filePath} is not a SQLite database (${(error as Error).message})`);
    }
    this.db?.close();
    this.db = db;
    this.loadedMtimeMs = info.mtimeMs;
  }

  /** Change counters used to tell whether a statement wrote anything, including DDL. */
  private changeMarker(): string {
    const db = this.database();
    const changes = db.exec('SELECT total_changes()')[0]?.values[0]?.[0];
    const schema = db.exec('PRAGMA schema_version')[0]?.values[0]?.[0];
    return `${changes}:${schema}`;
  }

  /** Writes to disk; if that fails, reloads the file so memory never shows unsaved changes. */
  private async persistOrReload(): Promise<void> {
    try {
      await this.persist();
    } catch (error) {
      await this.load().catch(() => undefined);
      throw error;
    }
  }

  private database(): Database {
    if (!this.db) {
      throw new Error('SQLite database is not open');
    }
    return this.db;
  }

  private run(
    sql: string,
    params: readonly CellValue[],
    maxRows = Number.MAX_SAFE_INTEGER,
  ): { columns: string[]; rows: CellValue[][]; truncated: boolean } {
    const statement = this.database().prepare(sql);
    try {
      statement.bind(params.map(toSqlValue));
      const columns = statement.getColumnNames();
      const rows: CellValue[][] = [];
      let truncated = false;
      while (statement.step()) {
        if (rows.length >= maxRows) {
          truncated = true;
          break;
        }
        rows.push(toCellRow(statement.get()));
      }
      return { columns, rows, truncated };
    } finally {
      statement.free();
    }
  }

  /** Writes the in-memory database back to disk, refusing if another program changed the file meanwhile. */
  private async persist(): Promise<void> {
    const current = await stat(this.options.filePath).catch(() => undefined);
    if (current && current.mtimeMs !== this.loadedMtimeMs) {
      throw new Error(
        `${this.options.filePath} was changed by another program, so your change was not saved. The file has been reloaded; run it again.`,
      );
    }
    const bytes = this.database().export();
    // sql.js export() resets connection pragmas.
    this.database().exec('PRAGMA foreign_keys = ON');
    const temp = `${this.options.filePath}.data-studio-tmp`;
    await writeFile(temp, bytes);
    await rename(temp, this.options.filePath);
    this.loadedMtimeMs = (await stat(this.options.filePath)).mtimeMs;
  }
}

function toSqlValue(value: CellValue): SqlValue {
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  return value;
}
