import { Alert, Anchor, Badge, Button, Group, Loader, ScrollArea, SegmentedControl, Select, Stack, Text, TextInput } from '@mantine/core';
import { IconAlertCircle, IconArchive, IconFolderOpen, IconHistory } from '@tabler/icons-react';
import { useState } from 'react';
import type {
  BackupHostMessage,
  BackupMode,
  BackupOptions,
  BackupWebviewMessage,
  RestoreOptions,
  ToolStatus,
} from '../../../src/shared/backupProtocol';
import { postMessage, useMessages } from '../../vscode';
import { BackupForm } from './BackupForm';
import { defaultOptions, DEFAULT_RESTORE, suggestedFileName } from './options';
import { MAX_LOG_LINES, OutputLog } from './OutputLog';
import { RestoreForm } from './RestoreForm';

type Init = Extract<BackupHostMessage, { type: 'init' }>;
type Finished = Extract<BackupHostMessage, { type: 'finished' }>;

function send(message: BackupWebviewMessage): void {
  postMessage(message);
}

function MissingTools({ tools, mode, dialect }: { tools: readonly ToolStatus[]; mode: BackupMode; dialect: Init['dialect'] }) {
  const needed: Record<string, readonly string[]> = {
    'postgres:backup': ['pgDumpPath'],
    'postgres:restore': ['pgRestorePath', 'psqlPath'],
    'mysql:backup': ['mysqldumpPath'],
    'mysql:restore': ['mysqlPath'],
  };
  const missing = tools.filter((t) => !t.found && (needed[`${dialect}:${mode}`] ?? []).includes(t.setting));
  if (missing.length === 0) return null;
  return (
    <Alert color="yellow" variant="light" icon={<IconAlertCircle size={18} />} title="Client tools not found">
      {missing.map((t) => (
        <Text key={t.setting} size="sm">
          <code>{t.command}</code>: {t.detail}
        </Text>
      ))}
      <Text size="sm" mt={4}>
        Install the database client tools, or{' '}
        <Anchor component="button" size="sm" onClick={() => send({ type: 'openSettings' })}>
          set their paths in Settings
        </Anchor>
        , then reopen this tab.
      </Text>
    </Alert>
  );
}

interface PathFieldProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onBrowse: () => void;
  readonly description?: string;
}

function PathField({ label, value, onChange, onBrowse, description }: PathFieldProps) {
  return (
    <Group gap="xs" align="flex-end" wrap="nowrap">
      <TextInput style={{ flex: 1 }} label={label} description={description} value={value} onChange={(e) => onChange(e.currentTarget.value)} placeholder="Full path" />
      <Button variant="default" leftSection={<IconFolderOpen size={14} />} onClick={onBrowse}>
        Browse…
      </Button>
    </Group>
  );
}

export function BackupView() {
  const [init, setInit] = useState<Init | null>(null);
  const [mode, setMode] = useState<BackupMode>('backup');
  const [database, setDatabase] = useState('');
  const [catalog, setCatalog] = useState<{ schemas: readonly string[]; tables: readonly string[] }>({ schemas: [], tables: [] });
  const [options, setOptions] = useState<BackupOptions>({ kind: 'sqlite' });
  const [restore, setRestore] = useState<RestoreOptions>(DEFAULT_RESTORE);
  const [outputPath, setOutputPath] = useState('');
  const [inputPath, setInputPath] = useState('');
  const [running, setRunning] = useState(false);
  const [commandLine, setCommandLine] = useState('');
  const [lines, setLines] = useState<readonly string[]>([]);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [rejected, setRejected] = useState('');

  useMessages<BackupHostMessage>((m) => {
    switch (m.type) {
      case 'init':
        setInit(m);
        setMode(m.mode);
        setDatabase(m.database);
        setCatalog({ schemas: m.schemas, tables: m.tables });
        setOptions((o) => (o.kind === m.dialect ? o : defaultOptions(m.dialect)));
        return;
      case 'catalog':
        setCatalog({ schemas: m.schemas, tables: m.tables });
        return;
      case 'pickedPath':
        (m.purpose === 'output' ? setOutputPath : setInputPath)(m.path);
        return;
      case 'started':
        setCommandLine(m.commandLine);
        return;
      case 'output':
        setLines((prev) => [...prev, ...m.lines].slice(-MAX_LOG_LINES));
        return;
      case 'finished':
        setRunning(false);
        setFinished(m);
        return;
      case 'rejected':
        setRunning(false);
        setRejected(m.message);
        return;
    }
  });

  if (!init) {
    return (
      <Stack align="center" justify="center" h="100%">
        <Loader size="sm" />
      </Stack>
    );
  }

  const server = init.dialect !== 'sqlite';
  const directory = options.kind === 'postgres' && options.format === 'directory';
  const restoreBlocked = mode === 'restore' && init.readOnly;

  const chooseDatabase = (value: string | null) => {
    if (!value) return;
    setDatabase(value);
    setCatalog({ schemas: [], tables: [] });
    if (options.kind === 'mysql') setOptions({ ...options, tables: [] });
    send({ type: 'loadCatalog', database: value });
  };

  const start = () => {
    setRejected('');
    setFinished(null);
    setLines([]);
    setCommandLine('');
    setRunning(true);
    const db = server ? database : '';
    if (mode === 'backup') {
      send({ type: 'backup', request: { database: db, outputPath: outputPath.trim(), options } });
    } else {
      send({ type: 'restore', request: { database: db, inputPath: inputPath.trim(), options: restore } });
    }
  };

  const ready = !running && !restoreBlocked && (mode === 'backup' ? outputPath.trim() : inputPath.trim()) && (!server || database);

  return (
    <ScrollArea h="100%">
      <Stack gap="md" p="md" maw={900}>
        <Group gap="sm">
          <Text fw={600}>{init.connectionName}</Text>
          {init.environment === 'production' && <Badge color="red">Production</Badge>}
          {init.environment === 'staging' && <Badge color="yellow">Staging</Badge>}
          {init.readOnly && <Badge variant="outline">Read-only</Badge>}
        </Group>
        <SegmentedControl
          w={280}
          value={mode}
          disabled={running}
          onChange={(v) => setMode(v as BackupMode)}
          data={[
            { value: 'backup', label: 'Backup' },
            { value: 'restore', label: 'Restore' },
          ]}
        />
        <MissingTools tools={init.tools} mode={mode} dialect={init.dialect} />
        {restoreBlocked && (
          <Alert color="red" variant="light">This connection is read-only, so restoring into it is turned off.</Alert>
        )}
        {server ? (
          <Select
            label="Database"
            w={360}
            searchable
            allowDeselect={false}
            data={[...init.databases]}
            value={database || null}
            onChange={chooseDatabase}
            disabled={running}
          />
        ) : (
          <Text size="sm">Database file: <code>{init.database}</code></Text>
        )}
        {mode === 'backup' ? (
          <>
            <BackupForm options={options} schemas={catalog.schemas} tables={catalog.tables} onChange={setOptions} />
            <PathField
              label={directory ? 'Output folder' : 'Output file'}
              description={directory ? 'pg_dump creates this folder; it must not exist yet or be empty.' : undefined}
              value={outputPath}
              onChange={setOutputPath}
              onBrowse={() => send({ type: 'pickPath', purpose: 'output', directory, suggestedName: suggestedFileName(options, database || init.database) })}
            />
          </>
        ) : (
          <>
            <RestoreForm dialect={init.dialect} options={restore} onChange={setRestore} />
            <PathField
              label="Backup to restore"
              value={inputPath}
              onChange={setInputPath}
              onBrowse={() => send({ type: 'pickPath', purpose: 'input', directory: false, suggestedName: '' })}
              description={init.dialect === 'postgres' ? 'To restore a directory-format backup, type its folder path.' : undefined}
            />
          </>
        )}
        {rejected && (
          <Alert color="red" variant="light" icon={<IconAlertCircle size={18} />} withCloseButton onClose={() => setRejected('')}>
            {rejected}
          </Alert>
        )}
        <Group>
          <Button
            leftSection={mode === 'backup' ? <IconArchive size={16} /> : <IconHistory size={16} />}
            color={mode === 'restore' ? 'red' : undefined}
            disabled={!ready}
            loading={running}
            onClick={start}
          >
            {mode === 'backup' ? 'Start Backup' : 'Restore…'}
          </Button>
        </Group>
        <OutputLog
          running={running}
          commandLine={commandLine}
          lines={lines}
          finished={finished}
          onCancel={() => send({ type: 'cancel' })}
          onReveal={(path) => send({ type: 'reveal', path })}
        />
      </Stack>
    </ScrollArea>
  );
}
