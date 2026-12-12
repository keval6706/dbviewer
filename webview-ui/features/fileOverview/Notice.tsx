import { Alert, Button, Group, Stack, Text, Title } from '@mantine/core';
import { IconAlertCircle, IconDatabase, IconFileText, IconRefresh } from '@tabler/icons-react';
import type { OtherEditor } from '../../../src/shared/fileOverviewProtocol';
import { send } from './send';

const OTHER_LABEL: Readonly<Record<OtherEditor, string>> = { sqlite: 'Open as a SQLite database', duckdb: 'Open with DuckDB' };

export function OpenAsText() {
  return (
    <Button size="xs" variant="default" leftSection={<IconFileText size={14} />} onClick={() => send({ type: 'openAsText' })}>
      Open with the text editor
    </Button>
  );
}

interface NoticeProps {
  readonly title: string;
  readonly message: string;
  readonly detail?: string;
  /** Another Data Studio editor that can open the file. */
  readonly other?: OtherEditor;
}

/** Why the file cannot be shown, and what can be done instead. */
export function Notice({ title, message, detail, other }: NoticeProps) {
  return (
    <Stack p="lg" gap="md" maw={640}>
      <Title order={4} style={{ overflowWrap: 'anywhere' }}>{title}</Title>
      <Alert color="yellow" icon={<IconAlertCircle size={16} />}>
        <Text size="sm">{message}</Text>
        {detail && <Text size="xs" ff="monospace" mt={6} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{detail}</Text>}
      </Alert>
      <Group gap="xs">
        {other && (
          <Button size="xs" leftSection={<IconDatabase size={14} />} onClick={() => send({ type: 'openWithOther' })}>
            {OTHER_LABEL[other]}
          </Button>
        )}
        <OpenAsText />
        <Button size="xs" variant="subtle" leftSection={<IconRefresh size={14} />} onClick={() => send({ type: 'refresh' })}>
          Try again
        </Button>
      </Group>
    </Stack>
  );
}
