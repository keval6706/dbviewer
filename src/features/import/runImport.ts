import type { DatabaseAdapter } from '../../adapters/types';
import type { ImportSummary } from '../../shared/importProtocol';
import { assertNever } from '../../shared/dialects';
import type { ImportHooks, ImportJob } from './job';
import { runServerImport } from './serverImport';
import { runSqliteImport } from './sqliteImport';

/**
 * Runs an import. For PostgreSQL and MySQL, `adapter` must be a session used only by this import,
 * because it holds a transaction open across many statements.
 */
export function runImport(adapter: DatabaseAdapter, job: ImportJob, hooks: ImportHooks): Promise<ImportSummary> {
  if (adapter.dialect !== job.dialect) {
    throw new Error('The connection type changed; reopen the import.');
  }
  switch (job.dialect) {
    case 'sqlite':
      return runSqliteImport(adapter, job, hooks);
    case 'postgres':
    case 'mysql':
      return runServerImport(adapter, job, hooks);
    case 'duckdb':
      throw new Error('Importing into DuckDB is not supported.');
    default:
      return assertNever(job.dialect);
  }
}
