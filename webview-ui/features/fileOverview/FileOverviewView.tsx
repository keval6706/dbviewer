import { Loader, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import type { FileOverviewHostMessage, FileOverviewState, RowCount } from '../../../src/shared/fileOverviewProtocol';
import { useMessages } from '../../vscode';
import { DatabaseOverview } from './DatabaseOverview';
import { EngineMissing } from './EngineMissing';
import { Notice } from './Notice';
import { ParquetOverview } from './ParquetOverview';

interface ViewState {
  readonly overview: FileOverviewState | null;
  readonly counts: ReadonlyMap<string, RowCount>;
}

function reduce(state: ViewState, m: FileOverviewHostMessage): ViewState {
  if (m.type === 'state') {
    // A new load starts counting again; keep counts only while the same list is shown.
    const keep = m.state.phase === 'ready' && state.overview?.phase === 'ready';
    return { overview: m.state, counts: keep ? state.counts : new Map() };
  }
  return { ...state, counts: new Map([...state.counts, [m.id, m.count]]) };
}

/** Custom editor for SQLite, DuckDB and Parquet files: what is in the file, and shortcuts into Data Studio. */
export function FileOverviewView() {
  const [{ overview, counts }, setState] = useState<ViewState>({ overview: null, counts: new Map() });
  useMessages<FileOverviewHostMessage>((m) => setState((s) => reduce(s, m)));

  if (!overview || overview.phase === 'loading') {
    return (
      <Stack align="center" justify="center" h="100%" gap="xs">
        <Loader size="sm" />
        {overview && <Text size="sm" c="dimmed">Opening {overview.fileName}…</Text>}
      </Stack>
    );
  }
  switch (overview.phase) {
    case 'notDatabase':
      return <Notice title={overview.fileName} message={overview.message} other={overview.other} />;
    case 'error':
      return <Notice title={overview.fileName} message={overview.message} detail={overview.detail} />;
    case 'engineMissing':
      return <EngineMissing state={overview} />;
    case 'ready':
      return <DatabaseOverview file={overview.file} objects={overview.objects} counts={counts} />;
    case 'parquet':
      return <ParquetOverview state={overview} />;
  }
}
