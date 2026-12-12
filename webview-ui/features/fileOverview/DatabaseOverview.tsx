import { Box, Button, ScrollArea, Stack, Text } from '@mantine/core';
import { IconListTree, IconSchema, IconTerminal2 } from '@tabler/icons-react';
import type { FileDetails, FileObjectEntry, RowCount } from '../../../src/shared/fileOverviewProtocol';
import { Header } from './Header';
import { ObjectTable } from './ObjectTable';
import { send } from './send';

interface DatabaseOverviewProps {
  readonly file: FileDetails;
  readonly objects: readonly FileObjectEntry[];
  readonly counts: ReadonlyMap<string, RowCount>;
}

/** A SQLite or DuckDB database: its tables and views. */
export function DatabaseOverview({ file, objects, counts }: DatabaseOverviewProps) {
  return (
    <Stack gap={0} h="100%">
      <Header file={file}>
        <Button size="xs" variant="default" leftSection={<IconTerminal2 size={14} />} onClick={() => send({ type: 'newQuery' })}>New query</Button>
        <Button size="xs" variant="default" leftSection={<IconSchema size={14} />} onClick={() => send({ type: 'erDiagram' })} disabled={objects.length === 0}>
          ER diagram
        </Button>
        <Button size="xs" variant="default" leftSection={<IconListTree size={14} />} onClick={() => send({ type: 'showInConnections' })}>
          Show in Connections
        </Button>
      </Header>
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
              onOpen={(id) => send({ type: 'openObject', id })}
              onQuery={(id) => send({ type: 'newQuery', id })}
            />
          </Box>
        )}
      </ScrollArea>
    </Stack>
  );
}
