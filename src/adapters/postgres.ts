import pg from 'pg';
import type { CellValue, ColumnInfo, QueryResult, SqlStatement, TableRef } from '../shared/types';
import type { DatabaseAdapter, NetworkTarget, QueryOptions, TableInfo } from './types';
import { toCellRow } from './values';
import { rowMissingError } from '../sql/dialect';

export interface PostgresOptions extends NetworkTarget {
  readonly user: string;
  readonly password: string;
  readonly database: string;
  readonly ssl: boolean;
  /** Reject servers whose certificate is not trusted. */
  readonly sslVerify: boolean;
}

// Date and time types are kept as the server's text so they round-trip through edits unchanged.
const TEXT_TYPE_OIDS = [1082, 1083, 1114, 1184, 1266];

function textTypes(): pg.CustomTypesConfig {
  return {
    getTypeParser: ((oid: number, format?: string) =>
      TEXT_TYPE_OIDS.includes(oid)
        ? (value: string) => value
        : pg.types.getTypeParser(oid, format as 'text')) as pg.CustomTypesConfig['getTypeParser'],
  };
}

export class PostgresAdapter implements DatabaseAdapter {
  readonly dialect = 'postgres' as const;
  private client: pg.Client | undefined;

  constructor(private readonly options: PostgresOptions) {}

  async connect(): Promise<void> {
    const client = new pg.Client({
      host: this.options.host,
      port: this.options.port,
      user: this.options.user,
      password: this.options.password,
      database: this.options.database,
      ssl: this.options.ssl ? { rejectUnauthorized: this.options.sslVerify } : false,
      types: textTypes(),
      connectionTimeoutMillis: 15_000,
      application_name: 'Data Studio',
    });
    // A dropped connection must not crash the extension host; mark it dead so the manager reconnects.
    const markDead = () => {
      if (this.client === client) {
        this.client = undefined;
      }
    };
    client.on('error', markDead);
    client.on('end', markDead);
    await client.connect();
    this.client = client;
  }

  isAlive(): boolean {
    return this.client !== undefined;
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    await client?.end();
  }

  async listSchemas(): Promise<string[]> {
    const result = await this.connection().query<{ nspname: string }>(
      `SELECT nspname FROM pg_namespace
       WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
       ORDER BY nspname`,
    );
    return result.rows.map((r) => r.nspname);
  }

  async listTables(schema: string): Promise<TableInfo[]> {
    const result = await this.connection().query<{ relname: string; relkind: string }>(
      `SELECT c.relname, c.relkind FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
       ORDER BY c.relname`,
      [schema],
    );
    return result.rows.map((r) => ({
      schema,
      name: r.relname,
      kind: r.relkind === 'v' || r.relkind === 'm' ? 'view' : 'table',
    }));
  }

  async listColumns(table: TableRef): Promise<ColumnInfo[]> {
    const result = await this.connection().query<{
      name: string;
      data_type: string;
      nullable: boolean;
      default_value: string | null;
      is_pk: boolean;
    }>(
      `SELECT a.attname AS name,
              format_type(a.atttypid, a.atttypmod) AS data_type,
              NOT a.attnotnull AS nullable,
              pg_get_expr(d.adbin, d.adrelid) AS default_value,
              EXISTS (
                SELECT 1 FROM pg_index i
                WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY(i.indkey)
              ) AS is_pk
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
       ORDER BY a.attnum`,
      [table.schema, table.name],
    );
    return result.rows.map((r) => ({
      name: r.name,
      dataType: r.data_type,
      nullable: r.nullable,
      isPrimaryKey: r.is_pk,
      defaultValue: r.default_value,
    }));
  }

  async query(sql: string, params: readonly CellValue[], options: QueryOptions): Promise<QueryResult> {
    const started = performance.now();
    const result = await this.connection()
      .query({ text: sql, values: [...params], rowMode: 'array' })
      .catch((error: unknown) => this.markDeadOnFatal(error));
    // A multi-statement string without params returns an array; report the last one.
    const last = Array.isArray(result) ? (result[result.length - 1] as pg.QueryArrayResult) : result;
    const columns = (last.fields ?? []).map((f) => f.name);
    const allRows = last.rows ?? [];
    const kept = allRows.slice(0, options.maxRows).map((row) => toCellRow(row as unknown[]));
    return {
      sql,
      columns,
      rows: kept,
      affectedRows: columns.length === 0 ? last.rowCount : null,
      truncated: allRows.length > options.maxRows,
      durationMs: performance.now() - started,
    };
  }

  async executeInTransaction(statements: readonly SqlStatement[]): Promise<number> {
    const client = this.connection();
    await client.query('BEGIN');
    let affected = 0;
    try {
      for (const statement of statements) {
        const result = await client.query(statement.sql, [...statement.params]);
        if (statement.mustAffectRow && !result.rowCount) {
          throw rowMissingError();
        }
        affected += result.rowCount ?? 0;
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      this.markDeadOnFatal(error);
    }
    return affected;
  }

  /**
   * Marks the session dead when the error means the connection is gone: a FATAL/PANIC server error,
   * or a socket-level failure. Ordinary SQL errors and our own errors leave it alive.
   */
  private markDeadOnFatal(error: unknown): never {
    const fatal =
      error instanceof pg.DatabaseError
        ? error.severity === 'FATAL' || error.severity === 'PANIC'
        : /Connection terminated|ECONNRESET|EPIPE|ETIMEDOUT|not queryable/i.test(String((error as Error)?.message ?? ''));
    if (fatal) {
      const client = this.client;
      this.client = undefined;
      void client?.end().catch(() => undefined);
    }
    throw error;
  }

  private connection(): pg.Client {
    if (!this.client) {
      throw new Error('Not connected to PostgreSQL. Reconnect and try again.');
    }
    return this.client;
  }
}
