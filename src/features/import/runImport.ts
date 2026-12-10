import type { DatabaseAdapter } from '../../adapters/types';
import type { ImportSummary } from '../../shared/importProtocol';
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
  return job.dialect === 'sqlite' ? runSqliteImport(adapter, job, hooks) : runServerImport(adapter, job, hooks);
}
