import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import '@mantine/dates/styles.css';
import '@mantine/code-highlight/styles.css';
import './styles.css';
import { setNonce } from 'get-nonce';
import { createRoot } from 'react-dom/client';
import type { WebviewKind } from '../src/shared/protocol';
import { ConnectionForm } from './ConnectionForm';
import { ResultsView } from './ResultsView';
import { TableView } from './TableView';
import { BackupView } from './features/backup/BackupView';
import { CompareView } from './features/compare/CompareView';
import { CsvViewerView } from './features/csvViewer/CsvViewerView';
import { ErdView } from './features/erd/ErdView';
import { FileOverviewView } from './features/fileOverview/FileOverviewView';
import { ImportView } from './features/import/ImportView';
import { MonitorView } from './features/monitor/MonitorView';
import { PlanView } from './features/plan/PlanView';
import { ScriptsView } from './features/scripts/ScriptsView';
import { AppProvider } from './theme';

// Mantine's scroll lock (used by Modal and Drawer) injects a <style> tag; it must carry the CSP nonce.
setNonce(document.body.dataset.nonce ?? '');

const kind = document.body.dataset.kind as WebviewKind;
const views: Record<WebviewKind, () => React.JSX.Element> = {
  results: ResultsView,
  table: TableView,
  connection: ConnectionForm,
  plan: PlanView,
  erd: ErdView,
  import: ImportView,
  compare: CompareView,
  monitor: MonitorView,
  backup: BackupView,
  scripts: ScriptsView,
  fileOverview: FileOverviewView,
  csvViewer: CsvViewerView,
};
const View = views[kind] ?? ResultsView;

createRoot(document.getElementById('root')!).render(
  <AppProvider>
    <View />
  </AppProvider>,
);
