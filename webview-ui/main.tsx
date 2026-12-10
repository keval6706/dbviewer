import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import type { WebviewKind } from '../src/shared/protocol';
import { ConnectionForm } from './ConnectionForm';
import { ResultsView } from './ResultsView';
import { TableView } from './TableView';
import { AppProvider } from './theme';

const kind = document.body.dataset.kind as WebviewKind;
const views: Record<WebviewKind, () => React.JSX.Element> = {
  results: ResultsView,
  table: TableView,
  connection: ConnectionForm,
};
const View = views[kind] ?? ResultsView;

createRoot(document.getElementById('root')!).render(
  <AppProvider>
    <View />
  </AppProvider>,
);
