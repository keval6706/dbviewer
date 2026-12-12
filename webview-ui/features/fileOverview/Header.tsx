import { ActionIcon, Badge, Box, Group, Stack, Text, Title, Tooltip } from '@mantine/core';
import { IconRefresh } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import type { FileDetails } from '../../../src/shared/fileOverviewProtocol';
import { formatBytes } from '../monitor/format';
import { send } from './send';

interface HeaderProps {
  readonly file: FileDetails;
  /** Buttons before Refresh. */
  readonly children: ReactNode;
}

/** Name, path and size of the file, with the page's buttons. */
export function Header({ file, children }: HeaderProps) {
  return (
    <Group gap="xs" px="sm" py={8} className="toolbar" align="flex-start">
      <Stack gap={2} miw={0} style={{ flex: '1 1 320px' }}>
        <Group gap="xs">
          <Title order={4} style={{ overflowWrap: 'anywhere' }}>{file.fileName}</Title>
          {file.readOnly && <Badge variant="outline">Read-only</Badge>}
          {file.unsaved && (
            <Tooltip label="Kept for this window only (setting dataStudio.sqlite.saveOpenedFiles is off)">
              <Badge variant="light" color="gray">Not saved</Badge>
            </Tooltip>
          )}
        </Group>
        <Text size="xs" c="dimmed" ff="monospace" style={{ overflowWrap: 'anywhere' }}>{file.path}</Text>
        <Text size="xs" c="dimmed">
          {formatBytes(file.sizeBytes)} · {file.engine} · Connection “{file.connectionName}”
        </Text>
      </Stack>
      <Box>
        <Group gap="xs">
          {children}
          <Tooltip label="Refresh">
            <ActionIcon variant="default" aria-label="Refresh" onClick={() => send({ type: 'refresh' })}>
              <IconRefresh size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Box>
    </Group>
  );
}
