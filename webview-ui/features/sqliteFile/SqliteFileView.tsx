import { ActionIcon, Alert, Badge, Box, Button, Group, Loader, ScrollArea, Stack, Text, Title, Tooltip } from '@mantine/core';
import { IconAlertCircle, IconFileText, IconListTree, IconRefresh, IconSchema, IconTerminal2 } from '@tabler/icons-react';
import { useState } from 'react';
import type {
  RowCount,
  SqliteFileDetails,
  SqliteFileHostMessage,
  SqliteFileWebviewMessage,
  SqliteObjectEntry,
  SqliteOverviewState,
} from '../../../src/shared/sqliteFileProtocol';
import { postMessage, useMessages } from '../../vscode';
import { formatBytes } from '../monitor/format';
import { ObjectTable } from './ObjectTable';

interface ViewState {
  readonly overview: SqliteOverviewState | null;
  readonly counts: ReadonlyMap<string, RowCount>;
}

function send(message: SqliteFileWebviewMessage): void {
  postMessage(message);
}

function reduce(state: ViewState, m: SqliteFileHostMessage): ViewState {
  if (m.type === 'state') {
    // A new load starts counting again; keep counts only while the same list is shown.
    const counts = m.state.phase === 'ready' && state.overview?.phase === 'ready' ? state.counts : new Map<string, RowCount>();
    return { overview: m.state, counts: m.state.phase === 'loading' ? new Map() : counts };
  }
  return { ...state, counts: new Map([...state.counts, [m.name, m.count]]) };
}

function OpenAsText() {
  return (
    <Button size="xs" variant="default" leftSection={<IconFileText size={14} />} onClick={() => send({ type: 'openAsText' })}>
      Open with the text editor
    </Button>
  );
}

function Notice({ title, message, detail }: { readonly title: string; readonly message: string; readonly detail?: string }) {
  return (
    <Stack p="lg" gap="md" maw={640}>
      <Title order={4}>{title}</Title>
      <Alert color="yellow" icon={<IconAlertCircle size={16} />}>
        <Text size="sm">{message}</Text>
        {detail && <Text size="xs" c="dimmed" ff="monospace" mt={6} style={{ whiteSpace: 'pre-wrap' }}>{detail}</Text>}
      </Alert>
      <Group gap="xs">
        <OpenAsText />
        <Button size="xs" variant="subtle" leftSection={<IconRefresh size={14} />} onClick={() => send({ type: 'refresh' })}>
          Try again
        </Button>
      </Group>
    </Stack>
  );
}

function Details({ file }: { readonly file: SqliteFileDetails }) {
  return (
    <Stack gap={2}>
      <Group gap="xs">
        <Title order={4}>{file.fileName}</Title>
        {file.readOnly && <Badge variant="outline">Read-only</Badge>}
        {file.unsaved && (
          <Tooltip label="Kept for this window only (setting dataStudio.sqlite.saveOpenedFiles is off)">
            <Badge variant="light" color="gray">Not saved</Badge>
          </Tooltip>
        )}
      </Group>
      <Text size="xs" c="dimmed" ff="monospace" style={{ wordBreak: 'break-all' }}>{file.path}</Text>
      <Text size="xs" c="dimmed">
        {formatBytes(file.sizeBytes)} · SQLite {file.sqliteVersion || 'version unknown'} · Connection “{file.connectionName}”
      </Text>
    </Stack>
  );
}

interface ReadyProps {
  readonly file: SqliteFileDetails;
  readonly objects: readonly SqliteObjectEntry[];
  readonly counts: ReadonlyMap<string, RowCount>;
}

function Ready({ file, objects, counts }: ReadyProps) {
  return (
    <Stack gap={0} h="100%">
      <Group gap="xs" px="sm" py={8} className="toolbar" wrap="nowrap" align="flex-start">
        <Details file={file} />
        <Box style={{ flex: 1 }} />
        <Button size="xs" variant="default" leftSection={<IconTerminal2 size={14} />} onClick={() => send({ type: 'newQuery' })}>New query</Button>
        <Button size="xs" variant="default" leftSection={<IconSchema size={14} />} onClick={() => send({ type: 'erDiagram' })} disabled={objects.length === 0}>
          ER diagram
        </Button>
        <Button size="xs" variant="default" leftSection={<IconListTree size={14} />} onClick={() => send({ type: 'showInConnections' })}>
          Show in Connections
        </Button>
        <Tooltip label="Refresh">
          <ActionIcon variant="default" aria-label="Refresh" onClick={() => send({ type: 'refresh' })}>
            <IconRefresh size={16} />
          </ActionIcon>
        </Tooltip>
      </Group>
      <ScrollArea style={{ flex: 1 }}>
        {objects.length === 0 ? (
          <Stack align="center" p="xl" gap="sm">
            <Text size="sm">This database has no tables yet.</Text>
            <Button size="xs" leftSection={<IconTerminal2 size={14} />} onClick={() => send({ type: 'newQuery' })}>New query</Button>
          </Stack>
        ) : (
          <Box p="sm">
            <ObjectTable
              objects={objects}
              counts={counts}
              onOpen={(name) => send({ type: 'openObject', name })}
              onQuery={(name) => send({ type: 'newQuery', name })}
            />
          </Box>
        )}
      </ScrollArea>
    </Stack>
  );
}

/** Custom editor for a SQLite file: details, tables and views, and shortcuts into Data Studio. */
export function SqliteFileView() {
  const [state, setState] = useState<ViewState>({ overview: null, counts: new Map() });
  useMessages<SqliteFileHostMessage>((m) => setState((s) => reduce(s, m)));
  const overview = state.overview;

  if (!overview || overview.phase === 'loading') {
    return (
      <Stack align="center" justify="center" h="100%" gap="xs">
        <Loader size="sm" />
        {overview && <Text size="sm" c="dimmed">Opening {overview.fileName}…</Text>}
      </Stack>
    );
  }
  if (overview.phase === 'notDatabase') return <Notice title={overview.fileName} message={overview.message} />;
  if (overview.phase === 'error') return <Notice title={overview.fileName} message={overview.message} detail={overview.detail} />;
  return <Ready file={overview.file} objects={overview.objects} counts={state.counts} />;
}
