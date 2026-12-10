import pg from 'pg';
import type { CellValue, ColumnInfo, QueryResult, SqlStatement, TableRef } from '../shared/types';
import type { DatabaseAdapter, NetworkTarget, QueryOptions, TableInfo } from './types';
import { QueryControl } from './queryControl';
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

  /**
   * Streams rows instead of buffering the whole result, so a huge SELECT cannot exhaust memory.
   * Once `maxRows` is passed (or on cancel or timeout) the statement is cancelled on the server.
   */
  async query(sql: string, params: readonly CellValue[], options: QueryOptions): Promise<QueryResult> {
    const started = performance.now();
    const client = this.connection();
    const pid = (client as unknown as { processID?: number }).processID;
    const control = new QueryControl(options, () => this.cancelBackend(pid));
    let rows: CellValue[][] = [];
    let current: unknown;
    let truncated = false;

    // The typings omit rowMode on Query, but the driver supports it.
    const config: pg.QueryArrayConfig = { text: sql, values: [...params], rowMode: 'array' };
    const query = new pg.Query(config as pg.QueryConfig);
    // A row listener stops pg from buffering rows itself.
    query.on('row', (row: unknown[], result: unknown) => {
      if (result !== current) {
        // A later statement in a multi-statement string: keep only the last result, as before.
        current = result;
        rows = [];
        truncated = false;
      }
      if (rows.length < options.maxRows) {
        rows.push(toCellRow(row));
      } else if (!truncated) {
        truncated = true;
        control.stop('limit');
      }
    });

    let last: pg.QueryArrayResult | undefined;
    try {
      const results = await new Promise<unknown>((resolve, reject) => {
        query.on('end', resolve);
        query.on('error', reject);
        void client.query(query);
      });
      last = (Array.isArray(results) ? results[results.length - 1] : results) as pg.QueryArrayResult;
      if (last !== current) {
        // The final statement is not the one that produced rows (e.g. "SELECT 1; UPDATE ..."): report the final one.
        rows = [];
        truncated = false;
      }
    } catch (error) {
      await control.settle();
      if (control.reason === 'limit' && isCancelError(error)) {
        last = undefined;
      } else {
        this.markDeadOnFatal(control.explain(error));
      }
    }
    await control.settle();
    const columns = (last?.fields ?? (current as pg.QueryArrayResult | undefined)?.fields ?? []).map((f) => f.name);
    control.throwIfStopped(columns.length > 0);
    return {
      sql,
      columns,
      rows: columns.length ? rows : [],
      affectedRows: columns.length === 0 ? (last?.rowCount ?? null) : null,
      truncated,
      durationMs: performance.now() - started,
    };
  }

  /** Cancels the statement running on backend `pid`, from a short-lived second connection. */
  private async cancelBackend(pid: number | undefined): Promise<void> {
    if (!pid) {
      return;
    }
    const side = new pg.Client({
      host: this.options.host,
      port: this.options.port,
      user: this.options.user,
      password: this.options.password,
      database: this.options.database,
      ssl: this.options.ssl ? { rejectUnauthorized: this.options.sslVerify } : false,
      connectionTimeoutMillis: 10_000,
      application_name: 'Data Studio (cancel)',
    });
    side.on('error', () => undefined);
    try {
      await side.connect();
      await side.query('SELECT pg_cancel_backend($1)', [pid]);
    } finally {
      await side.end().catch(() => undefined);
    }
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

/** SQLSTATE 57014: the statement was cancelled on request. */
function isCancelError(error: unknown): boolean {
  return error instanceof pg.DatabaseError && error.code === '57014';
}
