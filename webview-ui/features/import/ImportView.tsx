import { Alert, Badge, Container, Divider, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { IconAlertCircle, IconLock } from '@tabler/icons-react';
import type { ImportTarget } from '../../../src/shared/importProtocol';
import { FileSection } from './FileSection';
import { MappingTable } from './MappingTable';
import { OptionsSection } from './OptionsSection';
import { PreviewTable } from './PreviewTable';
import { RunSection } from './RunSection';
import { useImport } from './useImport';

const ENV_COLOR = { development: 'green', staging: 'yellow', production: 'red' } as const;

function Header({ target }: { readonly target: ImportTarget }) {
  const where = [target.database, target.dialect === 'sqlite' ? '' : target.schema].filter(Boolean).join(' / ');
  return (
    <Group gap="sm" align="center">
      <Title order={4}>Import into {target.table}</Title>
      <Text size="sm" c="dimmed">
        {target.connectionName}
        {where ? ` · ${where}` : ''}
      </Text>
      {target.environment !== 'none' && (
        <Badge color={ENV_COLOR[target.environment]} variant={target.environment === 'production' ? 'filled' : 'light'}>
          {target.environment}
        </Badge>
      )}
      {target.readOnly && (
        <Badge color="gray" leftSection={<IconLock size={12} />}>
          read-only
        </Badge>
      )}
    </Group>
  );
}

/** Import Data: choose a file, check the preview and column mapping, then import. */
export function ImportView() {
  const { state, pickFile, reparse, setSource, setOptions, start, cancel } = useImport();
  const { target, file } = state;

  if (state.targetError) {
    return (
      <Container size="md" py="lg">
        <Alert color="red" icon={<IconAlertCircle size={16} />} title="Cannot open the table">
          {state.targetError}
        </Alert>
      </Container>
    );
  }
  if (!target) {
    return (
      <Group justify="center" p="xl">
        <Loader size="sm" />
      </Group>
    );
  }

  const mapped = state.mapping.some((s) => s.kind !== 'skip');
  const blockedReason = target.readOnly
    ? 'This connection is read-only, so data cannot be imported.'
    : !file
      ? null
      : file.totalRows === 0
        ? 'The file has no data rows.'
        : !mapped
          ? 'Map at least one column.'
          : null;
  const canStart = !!file && !blockedReason && state.parsingName === null;

  return (
    <Container size="lg" py="md">
      <Stack gap="md">
        <Header target={target} />
        <FileSection
          file={file}
          error={state.fileError}
          parsingName={state.parsingName}
          disabled={state.running}
          onPick={pickFile}
          onReparse={reparse}
        />
        {file && (
          <>
            <Divider label={`Preview (first ${file.preview.length} rows)`} labelPosition="left" />
            <PreviewTable file={file} />
            <Divider label="Columns" labelPosition="left" />
            <MappingTable
              columns={target.columns}
              file={file}
              mapping={state.mapping}
              emptyAsNull={state.options.emptyAsNull}
              disabled={state.running}
              onChange={setSource}
            />
            <Divider label="Options" labelPosition="left" />
            <OptionsSection options={state.options} disabled={state.running} onChange={setOptions} />
            <Divider />
            <RunSection
              running={state.running}
              canStart={canStart}
              blockedReason={blockedReason}
              totalRows={file.totalRows}
              progress={state.progress}
              summary={state.summary}
              onStart={start}
              onCancel={cancel}
            />
          </>
        )}
      </Stack>
    </Container>
  );
}
