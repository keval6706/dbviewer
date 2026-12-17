import { readFile, stat, writeFile, rename } from 'node:fs/promises';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import type { CellValue, ColumnInfo, QueryResult, RowSink, SqlStatement, TableRef } from '../shared/types';
import type { ConstraintInfo, DatabaseAdapter, ForeignKeyInfo, IndexInfo, QueryOptions, SchemaObjects, TableInfo, TriggerInfo } from './types';
import { toCellRow } from './values';
import { QueryCancelledError } from './queryControl';
import { rowMissingError } from '../sql/dialect';
import { assertNoPendingWal, assertNoWalBeforeWrite } from './sqliteWal';

/** While streaming, how often to yield to the event loop and check for a cancel. */
const CANCEL_CHECK_ROWS = 1000;

export interface SqliteOptions {
  readonly filePath: string;
  /** Absolute path to sql-wasm.wasm. */
  readonly wasmPath: string;
  /** Never write the file; statements that change data are rejected and undone. */
  readonly readOnly?: boolean;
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

  async listDatabases(): Promise<string[]> {
    return ['main'];
  }

  async listSchemaObjects(): Promise<SchemaObjects> {
    return { routines: [], sequences: [], types: [] };
  }

  async listIndexes(table: TableRef): Promise<IndexInfo[]> {
    const list = this.run('SELECT name, "unique", origin FROM pragma_index_list(?)', [table.name]);
    return list.rows.map(([name, unique, origin]) => {
      const columns = this.run('SELECT name FROM pragma_index_info(?) ORDER BY seqno', [String(name)]).rows.map(([c]) =>
        c === null ? '<expression>' : String(c),
      );
      const sql = this.run("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?", [String(name)]).rows[0]?.[0];
      return {
        name: String(name),
        columns,
        unique: Number(unique) === 1,
        primary: origin === 'pk',
        method: 'btree',
        definition: sql ? String(sql) : `${origin === 'pk' ? 'PRIMARY KEY' : origin === 'u' ? 'UNIQUE' : 'INDEX'} (${columns.join(', ')})`,
      };
    });
  }

  async listForeignKeys(table: TableRef): Promise<ForeignKeyInfo[]> {
    const result = this.run('SELECT id, "table", "from", "to", on_update, on_delete FROM pragma_foreign_key_list(?) ORDER BY id, seq', [table.name]);
    const byId = new Map<number, { refTable: string; columns: string[]; refColumns: string[]; upd: string; del: string }>();
    const parentKeys = new Map<string, string[]>();
    // A missing "to" column means the parent's primary key, in key order.
    const parentKey = (parent: string): string[] => {
      const cached = parentKeys.get(parent);
      if (cached) return cached;
      const keys = this.run('SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk', [parent]).rows.map(([name]) => String(name));
      parentKeys.set(parent, keys);
      return keys;
    };
    for (const [id, refTable, from, to, upd, del] of result.rows) {
      const key = Number(id);
      const entry = byId.get(key) ?? { refTable: String(refTable), columns: [], refColumns: [], upd: String(upd), del: String(del) };
      entry.columns.push(String(from));
      if (to === null) {
        const keys = parentKey(entry.refTable);
        entry.refColumns.push(keys[entry.columns.length - 1] ?? '(primary key)');
      } else {
        entry.refColumns.push(String(to));
      }
      byId.set(key, entry);
    }
    return [...byId].map(([id, e]) => ({
      name: `fk_${table.name}_${id}`,
      columns: e.columns,
      refSchema: 'main',
      refTable: e.refTable,
      refColumns: e.refColumns,
      onUpdate: e.upd,
      onDelete: e.del,
    }));
  }

  async listConstraints(): Promise<ConstraintInfo[]> {
    // SQLite keeps CHECK constraints only inside the CREATE TABLE text; they are visible in the table's DDL.
    return [];
  }

  async listTriggers(table: TableRef): Promise<TriggerInfo[]> {
    const result = this.run("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? ORDER BY name", [table.name]);
    return result.rows.map(([name, sql]) => ({
      name: String(name),
      when: /\b((?:BEFORE|AFTER|INSTEAD\s+OF)\s+(?:INSERT|UPDATE|DELETE)\b)/i.exec(String(sql ?? ''))?.[1]?.toUpperCase() ?? '',
      definition: String(sql ?? ''),
    }));
  }

  async query(sql: string, params: readonly CellValue[], options: QueryOptions): Promise<QueryResult> {
    const started = performance.now();
    const before = this.changeMarker();
    const { columns, rows, truncated } = options.sink
      ? await this.stream(sql, params, options.sink, options.signal)
      : this.run(sql, params, options.maxRows);
    const affectedRows = columns.length === 0 ? this.database().getRowsModified() : null;
    if (this.options.readOnly) {
      if (this.changeMarker() !== before) {
        // The change only happened in memory: throw it away by reloading the untouched file.
        await this.load();
        throw new Error('This connection is read-only, so the change was not saved.');
      }
    } else if (!MAYBE_READ_ONLY.test(sql) || this.changeMarker() !== before) {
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
    if (this.options.readOnly) {
      throw new Error('This connection is read-only.');
    }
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
    // A non-empty -wal holds committed changes the main file does not have yet; see sqliteWal.ts. This is checked
    // whatever the header's journal mode says, because SQLite replays any non-empty -wal it finds.
    await assertNoPendingWal(this.options.filePath);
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

  /**
   * Writes to disk; if that fails, reloads the file so memory never shows unsaved changes.
   * If the reload fails too (say a -wal file appeared), the database is closed instead, so the next use reconnects.
   */
  private async persistOrReload(): Promise<void> {
    try {
      await this.persist();
    } catch (error) {
      await this.load().catch(() => {
        this.db?.close();
        this.db = undefined;
      });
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

  /**
   * Steps through the statement, handing each row to the sink and waiting whenever it asks to.
   * The database is in memory already, so this bounds only the rows held for the sink.
   */
  private async stream(
    sql: string,
    params: readonly CellValue[],
    sink: RowSink,
    signal: AbortSignal | undefined,
  ): Promise<{ columns: string[]; rows: CellValue[][]; truncated: boolean }> {
    const statement = this.database().prepare(sql);
    try {
      statement.bind(params.map(toSqlValue));
      const columns = statement.getColumnNames();
      if (columns.length > 0) await sink.columns(columns);
      let count = 0;
      while (statement.step()) {
        await sink.row(toCellRow(statement.get()));
        count += 1;
        if (count % CANCEL_CHECK_ROWS === 0) {
          // Let the cancel button's message through, then honour it.
          await new Promise<void>((resolve) => setImmediate(resolve));
          if (signal?.aborted) throw new QueryCancelledError();
        }
      }
      return { columns, rows: [], truncated: false };
    } finally {
      statement.free();
    }
  }

  /**
   * Writes the in-memory database back to disk, refusing if another program changed the file meanwhile.
   *
   * In WAL mode another program's writes go to `<file>-wal` and leave the main file's mtime alone, so the -wal is
   * checked as well: once it is non-empty, writing the main file would let SQLite replay that log over our file.
   *
   * sql.js exports the image in rollback-journal mode (header bytes 18 and 19 become 1), so saving a WAL-mode
   * database switches it to rollback mode. That is safe: the -wal was empty or missing when checked, and SQLite
   * opens a rollback-mode file with an empty -wal and a leftover -shm normally (it finds no frames to replay and
   * reads the main file). Programs that want WAL mode turn it back on with PRAGMA journal_mode=WAL.
   */
  private async persist(): Promise<void> {
    await assertNoWalBeforeWrite(this.options.filePath);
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
