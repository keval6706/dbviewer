import type { DuckDBModule } from '../../duckdb/engine';
import { getDuckDB } from '../../duckdb/engine';
import type { CellValue, ColumnInfo, QueryResult, SqlStatement, TableRef } from '../../shared/types';
import { rowMissingError } from '../../sql/dialect';
import { QueryControl } from '../queryControl';
import type { ConstraintInfo, DatabaseAdapter, ForeignKeyInfo, IndexInfo, QueryOptions, SchemaObjects, TableInfo, TriggerInfo } from '../types';
import * as catalog from './catalog';
import { DuckDbError, isFatalError } from './errors';
import { openDuckDb, type DuckDbLease } from './instances';
import { runSql, type RunOptions, type StatementContext, type StatementOutcome } from './statements';
import { createCellConverter, type CellConverter } from './values';

export interface DuckDbOptions {
  /** A DuckDB database, or a Parquet, CSV or JSON file to query through a view. */
  readonly filePath: string;
  /** Opens the database read-only and refuses statements that write anything, anywhere. */
  readonly readOnly?: boolean;
}

/** An interrupt that arrives between two engine calls is lost, so it is repeated until the query ends. */
const INTERRUPT_EVERY_MS = 100;

interface OpenConnection {
  readonly lease: DuckDbLease;
  readonly duckdb: DuckDBModule;
  readonly toCell: CellConverter;
}

/**
 * DuckDB, through the engine that is downloaded on first use. Adapters of the same file share one
 * database instance (see instances.ts), each with its own connection and transaction.
 */
export class DuckDbAdapter implements DatabaseAdapter {
  readonly dialect = 'duckdb' as const;
  private open: OpenConnection | undefined;
  /** What the connection is doing, so closing can wait for it: closing a busy connection is unsafe. */
  private running: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: DuckDbOptions) {}

  async connect(): Promise<void> {
    const lease = await openDuckDb(this.options.filePath, this.options.readOnly === true);
    const duckdb = await getDuckDB();
    this.open = { lease, duckdb, toCell: createCellConverter(duckdb) };
  }

  isAlive(): boolean {
    return this.open !== undefined;
  }

  async close(): Promise<void> {
    const open = this.open;
    this.open = undefined;
    if (!open) return;
    const interrupting = setInterval(() => open.lease.connection.interrupt(), INTERRUPT_EVERY_MS);
    open.lease.connection.interrupt();
    try {
      await this.running.catch(() => undefined);
    } finally {
      clearInterval(interrupting);
      open.lease.release();
    }
  }

  async listDatabases(): Promise<string[]> {
    return ['main'];
  }

  listSchemas(): Promise<string[]> {
    return catalog.listSchemas(this.catalogQuery);
  }

  listTables(schema: string): Promise<TableInfo[]> {
    return catalog.listTables(this.catalogQuery, schema);
  }

  listColumns(table: TableRef): Promise<ColumnInfo[]> {
    return catalog.listColumns(this.catalogQuery, table);
  }

  listSchemaObjects(schema: string): Promise<SchemaObjects> {
    return catalog.listSchemaObjects(this.catalogQuery, schema);
  }

  listIndexes(table: TableRef): Promise<IndexInfo[]> {
    return catalog.listIndexes(this.catalogQuery, table);
  }

  listForeignKeys(table: TableRef): Promise<ForeignKeyInfo[]> {
    return catalog.listForeignKeys(this.catalogQuery, table);
  }

  listConstraints(table: TableRef): Promise<ConstraintInfo[]> {
    return catalog.listConstraints(this.catalogQuery, table);
  }

  /** DuckDB has no triggers. */
  async listTriggers(): Promise<TriggerInfo[]> {
    return [];
  }

  async query(sql: string, params: readonly CellValue[], options: QueryOptions): Promise<QueryResult> {
    const started = performance.now();
    const { connection } = this.connected().lease;
    let interrupting: ReturnType<typeof setInterval> | undefined;
    const control = new QueryControl(options, async () => {
      connection.interrupt();
      interrupting = setInterval(() => connection.interrupt(), INTERRUPT_EVERY_MS);
    });
    try {
      const outcome = await this.run(sql, params, {
        maxRows: options.maxRows,
        sink: options.sink,
        stopped: () => control.reason !== null,
      });
      control.throwIfStopped(outcome.columns.length > 0);
      return {
        sql,
        columns: outcome.columns,
        rows: outcome.rows,
        affectedRows: outcome.affectedRows,
        truncated: outcome.truncated,
        durationMs: performance.now() - started,
      };
    } catch (error) {
      throw control.explain(error);
    } finally {
      clearInterval(interrupting);
      await control.settle();
    }
  }

  async executeInTransaction(statements: readonly SqlStatement[]): Promise<number> {
    await this.runPlain('BEGIN');
    let affected = 0;
    try {
      for (const statement of statements) {
        const { affectedRows } = await this.runPlain(statement.sql, statement.params);
        if (statement.mustAffectRow && !affectedRows) {
          throw rowMissingError();
        }
        affected += affectedRows ?? 0;
      }
      await this.runPlain('COMMIT');
    } catch (error) {
      // The failed statement may have ended the transaction already; the first error is what matters.
      await this.runPlain('ROLLBACK').catch(() => undefined);
      throw error;
    }
    return affected;
  }

  private readonly catalogQuery: catalog.CatalogQuery = async (sql, params = []) => (await this.runPlain(sql, params)).rows;

  private runPlain(sql: string, params: readonly CellValue[] = []): Promise<StatementOutcome> {
    return this.run(sql, params, { maxRows: Number.MAX_SAFE_INTEGER, stopped: () => false });
  }

  private run(sql: string, params: readonly CellValue[], options: RunOptions): Promise<StatementOutcome> {
    const { lease, duckdb, toCell } = this.connected();
    const context: StatementContext = {
      duckdb,
      toCell,
      connection: lease.connection,
      readOnly: this.options.readOnly === true,
      checkAttach: lease.checkAttach,
    };
    const closed = () => this.open?.lease !== lease;
    const task = runSql(context, sql, params, { ...options, stopped: () => options.stopped() || closed() });
    this.running = task;
    return task.catch((error: unknown) => {
      if (error instanceof DuckDbError && isFatalError(error)) {
        this.abandon(lease);
      }
      throw error;
    });
  }

  /** After a fatal error the instance answers nothing any more; the next use opens the file again. */
  private abandon(lease: DuckDbLease): void {
    if (this.open?.lease !== lease) return;
    this.open = undefined;
    lease.discard();
    lease.release();
  }

  private connected(): OpenConnection {
    if (!this.open) {
      throw new Error('Not connected to DuckDB. Reconnect and try again.');
    }
    return this.open;
  }
}
