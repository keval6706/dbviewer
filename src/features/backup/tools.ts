import * as vscode from 'vscode';
import type { BackupMode, ToolStatus } from '../../shared/backupProtocol';
import type { Dialect } from '../../shared/types';
import type { ToolPaths } from './jobs';
import { toolVersion } from './process';

interface ToolSetting {
  readonly key: keyof ToolPaths;
  readonly setting: string;
  readonly fallback: string;
}

const SETTINGS: readonly ToolSetting[] = [
  { key: 'pgDump', setting: 'pgDumpPath', fallback: 'pg_dump' },
  { key: 'pgRestore', setting: 'pgRestorePath', fallback: 'pg_restore' },
  { key: 'psql', setting: 'psqlPath', fallback: 'psql' },
  { key: 'mysqldump', setting: 'mysqldumpPath', fallback: 'mysqldump' },
  { key: 'mysql', setting: 'mysqlPath', fallback: 'mysql' },
];

/**
 * Only user (machine) settings are honoured: a workspace setting could otherwise point a tool path
 * at a program inside an untrusted repository, which would then run with the database password.
 */
function userValue(setting: string, fallback: string): string {
  const inspected = vscode.workspace.getConfiguration('dataStudio.backup').inspect<string>(setting);
  const value = inspected?.globalValue;
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

export function toolPaths(): ToolPaths {
  return Object.fromEntries(SETTINGS.map((s) => [s.key, userValue(s.setting, s.fallback)])) as unknown as ToolPaths;
}

function relevant(dialect: Dialect, mode: BackupMode): readonly (keyof ToolPaths)[] {
  if (dialect === 'postgres') return mode === 'backup' ? ['pgDump'] : ['pgRestore', 'psql'];
  if (dialect === 'mysql') return mode === 'backup' ? ['mysqldump'] : ['mysql'];
  return [];
}

/** Checks each tool the dialect needs (both modes) by running `--version`. */
export async function checkTools(dialect: Dialect): Promise<ToolStatus[]> {
  const paths = toolPaths();
  const keys = [...new Set([...relevant(dialect, 'backup'), ...relevant(dialect, 'restore')])];
  return Promise.all(
    keys.map(async (key) => {
      const setting = SETTINGS.find((s) => s.key === key) as ToolSetting;
      const command = paths[key];
      try {
        return { setting: setting.setting, command, found: true, detail: await toolVersion(command) };
      } catch (error) {
        return { setting: setting.setting, command, found: false, detail: (error as Error).message };
      }
    }),
  );
}
