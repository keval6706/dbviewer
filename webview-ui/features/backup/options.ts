import type { BackupOptions, MysqlBackupOptions, PgBackupOptions, PgDumpFormat, RestoreOptions } from '../../../src/shared/backupProtocol';
import type { Dialect } from '../../../src/shared/types';

export const DEFAULT_PG: PgBackupOptions = {
  kind: 'postgres',
  format: 'custom',
  content: 'all',
  includeSchemas: [],
  excludeSchemas: [],
  includeTables: [],
  excludeTables: [],
  noOwner: false,
  clean: false,
  ifExists: false,
};

export const DEFAULT_MYSQL: MysqlBackupOptions = {
  kind: 'mysql',
  singleTransaction: true,
  routines: true,
  triggers: true,
  events: false,
  noData: false,
  tables: [],
};

export const DEFAULT_RESTORE: RestoreOptions = {
  pgFormat: 'auto',
  clean: false,
  ifExists: false,
  noOwner: false,
  singleTransaction: true,
};

export function defaultOptions(dialect: Dialect): BackupOptions {
  if (dialect === 'postgres') return DEFAULT_PG;
  if (dialect === 'mysql') return DEFAULT_MYSQL;
  return { kind: 'sqlite' };
}

const PG_EXTENSIONS: Readonly<Record<PgDumpFormat, string>> = { plain: '.sql', custom: '.dump', tar: '.tar', directory: '' };

function stamp(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
}

/** e.g. "shop-20261211-0930.dump". */
export function suggestedFileName(options: BackupOptions, database: string, now = new Date()): string {
  const base = (database.split(/[\\/]/).pop() ?? 'backup').replace(/\.[^.]+$/, '') || 'backup';
  const safe = base.replace(/[^\w.-]+/g, '_');
  if (options.kind === 'postgres') return `${safe}-${stamp(now)}${PG_EXTENSIONS[options.format]}`;
  if (options.kind === 'mysql') return `${safe}-${stamp(now)}.sql`;
  const ext = /\.[^.\\/]+$/.exec(database)?.[0] ?? '.sqlite';
  return `${safe}-${stamp(now)}${ext}`;
}
