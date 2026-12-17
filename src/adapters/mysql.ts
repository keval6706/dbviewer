import type { Connection as CoreConnection } from 'mysql2';
import mysql, { type FieldPacket, type ResultSetHeader } from 'mysql2/promise';
import type { CellValue, ColumnInfo, QueryResult, ServerMessage, SqlStatement, TableRef } from '../shared/types';
import type {
  ConstraintInfo,
  DatabaseAdapter,
  ForeignKeyInfo,
  IndexInfo,
  NetworkTarget,
  QueryOptions,
  SchemaObjects,
  TableInfo,
  TriggerInfo,
} from './types';
import { QueryControl } from './queryControl';
import { RowFeeder } from './rowFeeder';
import { warningToMessage } from './mysqlWarnings';
import { toCellRow } from './values';
import { rowMissingError } from '../sql/dialect';

export interface MysqlOptions extends NetworkTarget {
  readonly user: string;
  readonly password: string;
  /** Optional default database. */
  readonly database: string;
  readonly ssl: boolean;
  /** Reject servers whose certificate is not trusted. */
  readonly sslVerify: boolean;
  /** Make every transaction in this session read-only on the server. */
  readonly readOnly?: boolean;
}

/** Most warnings shown for one statement. */
const MAX_WARNINGS = 100;

const SYSTEM_DATABASES = new Set(['information_schema', 'performance_schema', 'mysql', 'sys']);

function isResultHeader(value: unknown): value is ResultSetHeader {
  return typeof value === 'object' && value !== null && 'affectedRows' in value;
}

export class MysqlAdapter implements DatabaseAdapter {
  readonly dialect = 'mysql' as const;
  private connectionHandle: mysql.Connection | undefined;

  constructor(private readonly options: MysqlOptions) {}

  async connect(): Promise<void> {
    const connection = await mysql.createConnection({
      host: this.options.host,
      port: this.options.port,
      user: this.options.user,
      password: this.options.password,
      database: this.options.database || undefined,
      ssl: this.options.ssl ? { rejectUnauthorized: this.options.sslVerify } : undefined,
      // Keep dates and big numbers as text so they display and round-trip exactly.
      dateStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: true,
      decimalNumbers: false,
      multipleStatements: false,
      connectTimeout: 15_000,
    }).catch((error: unknown) => {
      throw explainConnectError(error);
    });
    const markDead = () => {
      if (this.connectionHandle === connection) {
        this.connectionHandle = undefined;
      }
    };
    connection.on('error', markDead);
    connection.on('end', markDead);
    if (this.options.readOnly) {
      // If that fails, refuse to connect rather than run without it, and close the socket.
      await connection.query('SET SESSION TRANSACTION READ ONLY').catch(async (error: unknown) => {
        await connection.end().catch(() => undefined);
        throw error;
      });
    }
    this.connectionHandle = connection;
  }

  isAlive(): boolean {
    return this.connectionHandle !== undefined;
  }

  async close(): Promise<void> {
    const connection = this.connectionHandle;
    this.connectionHandle = undefined;
    await connection?.end();
  }

  async listSchemas(): Promise<string[]> {
    const [rows] = await this.connection().query<mysql.RowDataPacket[]>('SHOW DATABASES');
    const names = rows.map((r) => String(Object.values(r)[0]));
    return names.filter((n) => !SYSTEM_DATABASES.has(n.toLowerCase()) || n === this.options.database);
  }

  async listTables(schema: string): Promise<TableInfo[]> {
    const [rows] = await this.connection().query<mysql.RowDataPacket[]>(
      `SELECT TABLE_NAME AS name, TABLE_TYPE AS type FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME`,
      [schema],
    );
    return rows.map((r) => ({
      schema,
      name: String(r.name),
      kind: String(r.type).toUpperCase() === 'VIEW' ? 'view' : 'table',
    }));
  }

  async listColumns(table: TableRef): Promise<ColumnInfo[]> {
    const [rows] = await this.connection().query<mysql.RowDataPacket[]>(
      `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable,
              COLUMN_DEFAULT AS dflt, COLUMN_KEY AS col_key, EXTRA AS extra
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
       ORDER BY ORDINAL_POSITION`,
      [table.schema, table.name],
    );
    return rows.map((r) => ({
      name: String(r.name),
      dataType: String(r.type),
      nullable: String(r.nullable).toUpperCase() === 'YES',
      isPrimaryKey: String(r.col_key).toUpperCase() === 'PRI',
      // auto_increment and generated columns are filled in by the server, so treat them as having a default.
      defaultValue: r.dflt !== null ? String(r.dflt) : /auto_increment|generated/i.test(String(r.extra ?? '')) ? String(r.extra) : null,
      ...enumValuesOf(String(r.type)),
      ...(/\b(VIRTUAL|STORED) GENERATED\b/i.test(String(r.extra ?? '')) ? { generated: true } : {}),
    }));
  }

  listDatabases(): Promise<string[]> {
    return this.listSchemas();
  }

  async listSchemaObjects(schema: string): Promise<SchemaObjects> {
    const [rows] = await this.connection().query<mysql.RowDataPacket[]>(
      `SELECT ROUTINE_NAME AS name, ROUTINE_TYPE AS type, DTD_IDENTIFIER AS returns
       FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY ROUTINE_NAME`,
      [schema],
    );
    return {
      routines: rows.map((r) => ({
        name: String(r.name),
        kind: String(r.type).toUpperCase() === 'PROCEDURE' ? 'procedure' : 'function',
        signature: '',
        returns: r.returns === null ? '' : String(r.returns),
      })),
      sequences: [],
      types: [],
    };
  }

  async listIndexes(table: TableRef): Promise<IndexInfo[]> {
    const [rows] = await this.connection().query<mysql.RowDataPacket[]>(
      `SELECT INDEX_NAME AS name, NON_UNIQUE AS non_unique, INDEX_TYPE AS method,
              COALESCE(COLUMN_NAME, EXPRESSION) AS col
       FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
       ORDER BY INDEX_NAME = 'PRIMARY' DESC, INDEX_NAME, SEQ_IN_INDEX`,
      [table.schema, table.name],
    );
    const byName = new Map<string, { unique: boolean; method: string; columns: string[] }>();
    for (const r of rows) {
      const name = String(r.name);
      const entry = byName.get(name) ?? { unique: Number(r.non_unique) === 0, method: String(r.method ?? '').toLowerCase(), columns: [] };
      entry.columns.push(String(r.col));
      byName.set(name, entry);
    }
    return [...byName].map(([name, e]) => ({
      name,
      columns: e.columns,
      unique: e.unique,
      primary: name === 'PRIMARY',
      method: e.method,
      definition: `${name === 'PRIMARY' ? 'PRIMARY KEY' : `${e.unique ? 'UNIQUE ' : ''}INDEX ${name}`} USING ${e.method.toUpperCase()} (${e.columns.join(', ')})`,
    }));
  }

  async listForeignKeys(table: TableRef): Promise<ForeignKeyInfo[]> {
    const [rows] = await this.connection().query<mysql.RowDataPacket[]>(
      `SELECT k.CONSTRAINT_NAME AS name, k.COLUMN_NAME AS col, k.REFERENCED_TABLE_SCHEMA AS ref_schema,
              k.REFERENCED_TABLE_NAME AS ref_table, k.REFERENCED_COLUMN_NAME AS ref_col,
              r.UPDATE_RULE AS upd, r.DELETE_RULE AS del
       FROM information_schema.KEY_COLUMN_USAGE k
       JOIN information_schema.REFERENTIAL_CONSTRAINTS r
         ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
       WHERE k.TABLE_SCHEMA = ? AND k.TABLE_NAME = ? AND k.REFERENCED_TABLE_NAME IS NOT NULL
       ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION`,
      [table.schema, table.name],
    );
    const byName = new Map<string, { columns: string[]; refColumns: string[]; refSchema: string; refTable: string; upd: string; del: string }>();
    for (const r of rows) {
      const name = String(r.name);
      const entry = byName.get(name) ?? {
        columns: [], refColumns: [], refSchema: String(r.ref_schema), refTable: String(r.ref_table), upd: String(r.upd), del: String(r.del),
      };
      entry.columns.push(String(r.col));
      entry.refColumns.push(String(r.ref_col));
      byName.set(name, entry);
    }
    return [...byName].map(([name, e]) => ({
      name, columns: e.columns, refSchema: e.refSchema, refTable: e.refTable, refColumns: e.refColumns, onUpdate: e.upd, onDelete: e.del,
    }));
  }

  async listConstraints(table: TableRef): Promise<ConstraintInfo[]> {
    // CHECK constraints exist from MySQL 8.0.16; older servers have no such table, so report none.
    const [rows] = await this.connection()
      .query<mysql.RowDataPacket[]>(
        `SELECT t.CONSTRAINT_NAME AS name, c.CHECK_CLAUSE AS clause
         FROM information_schema.TABLE_CONSTRAINTS t
         JOIN information_schema.CHECK_CONSTRAINTS c
           ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME
         WHERE t.TABLE_SCHEMA = ? AND t.TABLE_NAME = ? AND t.CONSTRAINT_TYPE = 'CHECK'
         ORDER BY t.CONSTRAINT_NAME`,
        [table.schema, table.name],
      )
      .catch(() => [[] as mysql.RowDataPacket[]] as const);
    return rows.map((r) => ({ name: String(r.name), type: 'check' as const, definition: `CHECK (${String(r.clause)})` }));
  }

  async listTriggers(table: TableRef): Promise<TriggerInfo[]> {
    const [rows] = await this.connection().query<mysql.RowDataPacket[]>(
      `SELECT TRIGGER_NAME AS name, ACTION_TIMING AS timing, EVENT_MANIPULATION AS event, ACTION_STATEMENT AS body
       FROM information_schema.TRIGGERS
       WHERE EVENT_OBJECT_SCHEMA = ? AND EVENT_OBJECT_TABLE = ?
       ORDER BY TRIGGER_NAME`,
      [table.schema, table.name],
    );
    return rows.map((r) => ({
      name: String(r.name),
      when: `${String(r.timing)} ${String(r.event)}`,
      definition: `CREATE TRIGGER ${String(r.name)} ${String(r.timing)} ${String(r.event)} ON ${table.name} FOR EACH ROW ${String(r.body)}`,
    }));
  }

  /**
   * Streams rows instead of buffering the whole result, so a huge SELECT cannot exhaust memory.
   * Once `maxRows` is passed (or on cancel or timeout) the statement is killed on the server.
   * With `options.sink` every row of the first result set goes to the sink instead.
   */
  async query(sql: string, params: readonly CellValue[], options: QueryOptions): Promise<QueryResult> {
    const started = performance.now();
    const connection = this.connection();
    const core = (connection as unknown as { connection: CoreConnection }).connection;
    const control = new QueryControl(options, () => this.killQuery(connection.threadId));
    const feeder = options.sink ? new RowFeeder(options.sink, { pause: () => core.pause(), resume: () => core.resume() }, () => control.stop('cancelled')) : undefined;
    const rows: CellValue[][] = [];
    let columns: string[] = [];
    let resultSets = 0;
    let affectedRows: number | null = null;
    let warnings = 0;
    let truncated = false;

    // A streaming query has no callback, so the driver reports a dropped connection only on the
    // connection itself (for example after KILL); without this the query would wait forever.
    let onLost: ((error?: unknown) => void) | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        onLost = (error?: unknown) =>
          reject(error instanceof Error ? error : new Error('Connection lost: The server closed the connection.'));
        connection.on('error', onLost);
        connection.on('end', onLost);
        // Without parameters, pass no values: the driver's client-side formatting would otherwise
        // treat a "?" inside a string literal as a placeholder.
        const query = core.query(params.length ? { sql, values: [...params], rowsAsArray: true } : { sql, rowsAsArray: true });
        query.on('fields', (fields: FieldPacket[] | undefined) => {
          // CALL ends with a status packet that reports no fields; it is not a result set.
          if (!fields?.length) {
            return;
          }
          resultSets += 1;
          // Only the first result set is streamed to a sink.
          if (feeder && resultSets > 1) return;
          // A new result set (several come back from CALL): keep only the last one.
          columns = fields.map((f) => f.name);
          rows.length = 0;
          truncated = false;
        });
        query.on('result', (row: unknown) => {
          if (isResultHeader(row)) {
            affectedRows = row.affectedRows;
            warnings = Math.max(warnings, Number((row as { warningStatus?: number }).warningStatus ?? 0));
          } else if (feeder) {
            if (resultSets === 1) feeder.row(columns, toCellRow(row as unknown[]));
          } else if (rows.length < options.maxRows) {
            rows.push(toCellRow(row as unknown[]));
          } else if (!truncated) {
            truncated = true;
            control.stop('limit');
          }
        });
        query.on('error', reject);
        query.on('end', () => resolve());
      });
    } catch (error) {
      await control.settle();
      if (feeder?.failed) {
        await feeder.finish([]);
      }
      if (!(control.reason === 'limit' && isInterrupted(error))) {
        throw control.explain(error);
      }
    } finally {
      if (onLost) {
        connection.off('error', onLost);
        connection.off('end', onLost);
      }
    }
    await control.settle();
    await feeder?.finish(columns);
    control.throwIfStopped(columns.length > 0);
    // The warning count of a SELECT is not exposed by the driver, so row-returning statements always ask.
    if (options.onMessage && control.reason === null && (warnings > 0 || columns.length > 0)) {
      await this.reportWarnings(options.onMessage);
    }
    return {
      sql,
      columns,
      rows: columns.length && !feeder ? rows : [],
      affectedRows: columns.length ? null : affectedRows,
      truncated,
      durationMs: performance.now() - started,
    };
  }

  /** Passes the warnings and notes of the last statement on. Best effort: a failure here never fails the run. */
  private async reportWarnings(onMessage: (message: ServerMessage) => void): Promise<void> {
    try {
      const [rows] = await this.connection().query<mysql.RowDataPacket[]>(`SHOW WARNINGS LIMIT ${MAX_WARNINGS}`);
      for (const row of rows) {
        onMessage(warningToMessage(row));
      }
    } catch {
      // The statement itself succeeded; missing warnings are not worth an error.
    }
  }

  /** Stops the statement running on `threadId`, from a short-lived second connection. */
  private async killQuery(threadId: number): Promise<void> {
    const side = await mysql.createConnection({
      host: this.options.host,
      port: this.options.port,
      user: this.options.user,
      password: this.options.password,
      ssl: this.options.ssl ? { rejectUnauthorized: this.options.sslVerify } : undefined,
      connectTimeout: 10_000,
    });
    side.on('error', () => undefined);
    try {
      await side.query('KILL QUERY ?', [threadId]);
    } finally {
      await side.end().catch(() => undefined);
    }
  }

  async executeInTransaction(statements: readonly SqlStatement[]): Promise<number> {
    const connection = this.connection();
    // START TRANSACTION would silently commit a transaction the user opened with BEGIN in an editor on this
    // shared session. DO 0 does nothing; its reply carries the server's "in transaction" flag.
    const [probe] = await connection.query('DO 0');
    assertNoOpenTransaction(isResultHeader(probe) ? probe.serverStatus : undefined);
    await connection.beginTransaction();
    let affected = 0;
    try {
      for (const statement of statements) {
        const [result] = await connection.execute(statement.sql, [...statement.params]);
        const rows = isResultHeader(result) ? result.affectedRows : 0;
        // mysql2 sets the FOUND_ROWS flag, so affectedRows counts matched rows even when values did not change.
        if (statement.mustAffectRow && rows === 0) {
          throw rowMissingError();
        }
        affected += rows;
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback().catch(() => undefined);
      throw error;
    }
    return affected;
  }

  private connection(): mysql.Connection {
    if (!this.connectionHandle) {
      throw new Error('Not connected to MySQL. Reconnect and try again.');
    }
    return this.connectionHandle;
  }
}

/** ER_QUERY_INTERRUPTED: the statement was stopped by KILL QUERY. */
function isInterrupted(error: unknown): boolean {
  return (error as { errno?: number } | null)?.errno === 1317;
}

/**
 * MySQL 8 sends caching_sha2_password logins over plain connections only while the server has the
 * password cached. Retrieving the RSA key in the clear is unsafe, so explain the safe fix instead.
 */
function explainConnectError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/caching_sha2_password/i.test(message) && /public key/i.test(message)) {
    return new Error(
      'The MySQL server needs a secure connection to check this password (caching_sha2_password). ' +
        'Turn on "Use SSL/TLS" for this connection; MySQL 8 servers support it by default. ' +
        'If the server uses a self-signed certificate, also turn off certificate verification.',
    );
  }
  return error instanceof Error ? error : new Error(message);
}

/** "enum('a','it''s')" -> { enumValues: ['a', "it's"] }; SET columns are marked so the editor allows several. */
export function enumValuesOf(columnType: string): { enumValues?: string[]; multiValue?: boolean } {
  const match = /^(enum|set)\((.*)\)$/is.exec(columnType.trim());
  if (!match) {
    return {};
  }
  const values = [...match[2].matchAll(/'((?:[^'\\]|''|\\.)*)'/g)].map((m) => m[1].replace(/''/g, "'").replace(/\\(.)/g, '$1'));
  return match[1].toLowerCase() === 'set' ? { enumValues: values, multiValue: true } : { enumValues: values };
}


/** The SERVER_STATUS_IN_TRANS bit of a MySQL OK reply. */
const SERVER_STATUS_IN_TRANS = 1;

/** Refuses to start a transaction of our own inside one the user opened. */
export function assertNoOpenTransaction(serverStatus: number | undefined): void {
  if (serverStatus !== undefined && (serverStatus & SERVER_STATUS_IN_TRANS) !== 0) {
    throw new Error(
      'A transaction is open on this connection (started with BEGIN, or autocommit is off, in a SQL editor). ' +
        'Run COMMIT or ROLLBACK there first, then try again.',
    );
  }
}
