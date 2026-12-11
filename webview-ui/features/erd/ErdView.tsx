import { Alert, Box, Button, Center, Loader, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertCircle, IconRefresh } from '@tabler/icons-react';
import { ReactFlowProvider } from '@xyflow/react';
import { useState } from 'react';
import type { ErdHostMessage, ErdModel, ErdWebviewMessage } from '../../../src/shared/erdProtocol';
import { postMessage, useMessages } from '../../vscode';
import { ErdDiagram } from './ErdDiagram';

type State =
  | { readonly kind: 'loading'; readonly title: string }
  | { readonly kind: 'error'; readonly error: string }
  | { readonly kind: 'ready'; readonly model: ErdModel; readonly version: number };

function reload(): void {
  postMessage<ErdWebviewMessage>({ type: 'reload' });
}

function notifyExport(message: Extract<ErdHostMessage, { type: 'erdExported' }>): void {
  if (message.error) {
    notifications.show({ color: 'red', message: message.error, autoClose: 8000 });
  } else if (message.copied) {
    notifications.show({ color: 'teal', message: `Copied the diagram as ${message.copied}`, autoClose: 4000 });
  } else if (message.path) {
    notifications.show({ color: 'teal', message: `Saved ${message.path}`, autoClose: 4000 });
  }
}

/** ER diagram of one or more schemas: tables, columns and foreign keys. */
export function ErdView() {
  const [state, setState] = useState<State>({ kind: 'loading', title: '' });

  useMessages<ErdHostMessage>((message) => {
    switch (message.type) {
      case 'erdLoading':
        setState((s) => (s.kind === 'ready' ? s : { kind: 'loading', title: message.title }));
        break;
      case 'erdModel':
        setState((s) => ({ kind: 'ready', model: message.model, version: s.kind === 'ready' ? s.version + 1 : 1 }));
        break;
      case 'erdError':
        setState({ kind: 'error', error: message.error });
        break;
      case 'erdExported':
        notifyExport(message);
        break;
    }
  });

  if (state.kind === 'loading') {
    return (
      <Center h="100%">
        <Stack align="center" gap="xs">
          <Loader size="sm" />
          <Text size="sm" c="dimmed">Reading tables and foreign keys…</Text>
        </Stack>
      </Center>
    );
  }
  if (state.kind === 'error') {
    return (
      <Box p="md">
        <Alert color="red" icon={<IconAlertCircle size={16} />} title="The ER diagram could not be drawn">
          <Text size="sm" mb="sm">{state.error}</Text>
          <Button size="xs" variant="default" leftSection={<IconRefresh size={14} />} onClick={reload}>
            Try again
          </Button>
        </Alert>
      </Box>
    );
  }
  const { model } = state;
  return (
    <Stack gap={0} h="100%">
      {model.warnings.map((warning) => (
        <Alert key={warning} color="yellow" radius={0} py={6} icon={<IconAlertCircle size={16} />}>
          <Text size="xs">{warning}</Text>
        </Alert>
      ))}
      {model.tables.length === 0 ? (
        <Box p="md">
          <Text size="sm" c="dimmed">No tables in {model.schemas.join(', ')}.</Text>
        </Box>
      ) : (
        <Box style={{ flex: 1, minHeight: 0 }}>
          <ReactFlowProvider key={state.version}>
            <ErdDiagram model={model} onReload={reload} />
          </ReactFlowProvider>
        </Box>
      )}
    </Stack>
  );
}
