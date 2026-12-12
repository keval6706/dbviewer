import { Alert, Button, Group, Stack, Text, Title } from '@mantine/core';
import { IconDownload, IconInfoCircle } from '@tabler/icons-react';
import type { FileOverviewState } from '../../../src/shared/fileOverviewProtocol';
import { OpenAsText } from './Notice';
import { send } from './send';

interface EngineMissingProps {
  readonly state: Extract<FileOverviewState, { phase: 'engineMissing' }>;
}

/** Shown instead of the file while DuckDB is not installed. Nothing happens until the button is pressed. */
export function EngineMissing({ state: { fileName, offer, busy, notice } }: EngineMissingProps) {
  const broken = offer.loadError !== undefined;
  return (
    <Stack p="lg" gap="md" maw={640}>
      <div>
        <Title order={4} style={{ overflowWrap: 'anywhere' }}>{fileName}</Title>
        <Text size="sm" mt={4}>
          {broken ? 'DuckDB is installed but could not be loaded, so this file cannot be shown.' : 'Data Studio needs DuckDB to open this file.'}
        </Text>
      </div>
      <Text size="sm" c="dimmed">
        DuckDB is the engine that reads Parquet files and DuckDB databases. It is too large to include in the extension, so it is
        downloaded once, when you first need it. Your file stays on this computer.
      </Text>
      <dl className="facts">
        <dt>Download</dt>
        <dd>{offer.downloadSize} ({offer.diskSize} on disk)</dd>
        <dt>Source</dt>
        <dd>{offer.source}, checked against a built-in SHA-512 checksum</dd>
        <dt>Version</dt>
        <dd>DuckDB {offer.version}</dd>
      </dl>
      {broken && <Text size="xs" c="dimmed" ff="monospace" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{offer.loadError}</Text>}
      {notice && (
        <Alert color="blue" role="status" icon={<IconInfoCircle size={16} />}>
          <Text size="sm">{notice}</Text>
        </Alert>
      )}
      <Group gap="xs">
        <Button size="xs" loading={busy} leftSection={<IconDownload size={14} />} onClick={() => send({ type: 'installEngine' })}>
          {broken ? 'Download DuckDB again' : 'Download DuckDB'}
        </Button>
        <OpenAsText />
      </Group>
      <Text size="xs" c="dimmed">You are asked to confirm first. There you can also install DuckDB from a file, without internet access.</Text>
    </Stack>
  );
}
