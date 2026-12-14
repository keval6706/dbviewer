import type * as vscode from 'vscode';
import { register as registerCompare } from './compare';
import { register as registerConnectionSetup } from './connectionSetup';
import type { FeatureContext } from './context';
import { register as registerCsvViewer } from './csvViewer';
import { register as registerDdl } from './ddl';
import { register as registerDuckDBEngine } from './duckdbEngine';
import { register as registerDuckDbFiles } from './duckdbFiles';
import { register as registerErd } from './erd';
import { register as registerFavorites } from './favorites';
import { register as registerBackup } from './backup';
import { register as registerImport } from './import';
import { register as registerMonitor } from './monitor';
import { register as registerObjects } from './objects';
import { register as registerResults } from './plan';
import { register as registerQuery } from './query';
import { register as registerRunToFile } from './runToFile';
import { register as registerQuickOpen } from './quickOpen';
import { register as registerSqliteFiles } from './sqliteFiles';

/** Every feature module, registered in this order when the extension activates. */
export const FEATURES: readonly ((ctx: FeatureContext) => vscode.Disposable[])[] = [
  registerQuery,
  registerResults,
  registerImport,
  registerCompare,
  registerConnectionSetup,
  registerMonitor,
  registerBackup,
  registerErd,
  registerDdl,
  registerFavorites,
  registerObjects,
  registerRunToFile,
  registerQuickOpen,
  registerSqliteFiles,
  registerDuckDBEngine,
  registerDuckDbFiles,
  registerCsvViewer,
];
