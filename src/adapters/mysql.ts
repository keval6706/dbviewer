import type { Connection as CoreConnection } from 'mysql2';
import mysql, { type FieldPacket, type ResultSetHeader } from 'mysql2/promise';
import type { CellValue, ColumnInfo, QueryResult, SqlStatement, TableRef } from '../shared/types';
import type { DatabaseAdapter, NetworkTarget, QueryOptions, TableInfo } from './types';
import { QueryControl } from './queryControl';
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
}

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
              COLUMN_DEFAULT AS dflt, COLUMN_KEY AS col_key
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
      defaultValue: r.dflt === null ? null : String(r.dflt),
    }));
  }

  /**
   * Streams rows instead of buffering the whole result, so a huge SELECT cannot exhaust memory.
   * Once `maxRows` is passed (or on cancel or timeout) the statement is killed on the server.
   */
  async query(sql: string, params: readonly CellValue[], options: QueryOptions): Promise<QueryResult> {
    const started = performance.now();
    const connection = this.connection();
    const core = (connection as unknown as { connection: CoreConnection }).connection;
    const control = new QueryControl(options, () => this.killQuery(connection.threadId));
    const rows: CellValue[][] = [];
    let columns: string[] = [];
    let affectedRows: number | null = null;
    let truncated = false;

    try {
      await new Promise<void>((resolve, reject) => {
        const query = core.query({ sql, values: [...params], rowsAsArray: true });
        query.on('fields', (fields: FieldPacket[]) => {
          // A new result set (several come back from CALL): keep only the last one.
          columns = (fields ?? []).map((f) => f.name);
          rows.length = 0;
          truncated = false;
        });
        query.on('result', (row: unknown) => {
          if (isResultHeader(row)) {
            affectedRows = row.affectedRows;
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
      if (!(control.reason === 'limit' && isInterrupted(error))) {
        throw control.explain(error);
      }
    }
    await control.settle();
    control.throwIfStopped(columns.length > 0);
    return {
      sql,
      columns,
      rows: columns.length ? rows : [],
      affectedRows: columns.length ? null : affectedRows,
      truncated,
      durationMs: performance.now() - started,
    };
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
