import { Alert, Box, Button, Group, Loader, MultiSelect, SimpleGrid, Stack, Text } from '@mantine/core';
import { IconAlertCircle, IconArrowsDiff, IconPlayerStop } from '@tabler/icons-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CompareConnection,
  CompareHostMessage,
  CompareResultView,
  CompareSide,
  CompareWebviewMessage,
  OptionLevel,
  TableSelection,
} from '../../../src/shared/compareProtocol';
import { postMessage, useMessages } from '../../vscode';
import { CompareResults } from './CompareResults';
import { commonColumns, defaultKeys, EMPTY_SIDE, formatCount, selectionOf, type SideState } from './model';
import { TablePicker } from './TablePicker';

type Sides = Readonly<Record<CompareSide, SideState>>;
type Progress = { readonly sourceRows: number; readonly targetRows: number };

const send = (message: CompareWebviewMessage) => postMessage(message);

/** Picks the schema to open first: the only one, PostgreSQL's "public", or none. */
function autoSchema(schemas: readonly string[]): string | null {
  if (schemas.length === 1) return schemas[0];
  return schemas.includes('public') ? 'public' : null;
}

/** Keeps the two pickers in sync with the host, ignoring answers to superseded requests. */
function usePickers(connections: readonly CompareConnection[]) {
  const [sides, setSides] = useState<Sides>({ source: EMPTY_SIDE, target: EMPTY_SIDE });
  const current = useRef<Sides>(sides);
  const pending = useRef(new Map<string, number>());
  const nextId = useRef(1);

  const patch = (side: CompareSide, change: Partial<SideState>): SideState => {
    const next = { ...current.current, [side]: { ...current.current[side], ...change } };
    current.current = next;
    setSides(next);
    return next[side];
  };
  const track = (key: string): number => {
    const id = nextId.current++;
    pending.current.set(key, id);
    return id;
  };
  const listOptions = (side: CompareSide, level: OptionLevel, state: SideState) => {
    if (!state.connectionId) return;
    const requestId = track(`${side}:${level}`);
    patch(side, { loading: true, error: null });
    send({ type: 'listOptions', requestId, side, level, connectionId: state.connectionId, database: state.database, schema: state.schema });
  };
  const listColumns = (side: CompareSide, state: SideState) => {
    const selection = selectionOf(state);
    if (!selection) return;
    const requestId = track(`${side}:columns`);
    patch(side, { loading: true, error: null });
    send({ type: 'listColumns', requestId, side, selection });
  };

  const chooseConnection = (side: CompareSide, id: string | null, preset?: Omit<TableSelection, 'connectionId'>) => {
    const state = patch(side, { ...EMPTY_SIDE, connectionId: id, database: preset?.database || null, schema: preset?.schema || null, table: preset?.table || null });
    if (!id) return;
    if (connections.find((c) => c.id === id)?.dialect === 'postgres') listOptions(side, 'databases', state);
    listOptions(side, 'schemas', state);
    if (state.schema) listOptions(side, 'tables', state);
    if (state.table) listColumns(side, state);
  };

  const choose = (side: CompareSide, level: OptionLevel, value: string | null) => {
    if (level === 'databases') {
      const state = patch(side, { database: value, schema: null, table: null, schemas: [], tables: [], columns: null });
      listOptions(side, 'schemas', state);
    } else if (level === 'schemas') {
      const state = patch(side, { schema: value, table: null, tables: [], columns: null });
      if (value) listOptions(side, 'tables', state);
    } else {
      const state = patch(side, { table: value, columns: null });
      if (value) listColumns(side, state);
    }
  };

  const receive = (message: Extract<CompareHostMessage, { type: 'options' | 'columns' }>) => {
    const key = `${message.side}:${message.type === 'options' ? message.level : 'columns'}`;
    if (pending.current.get(key) !== message.requestId) return;
    pending.current.delete(key);
    const stillLoading = [...pending.current.keys()].some((k) => k.startsWith(`${message.side}:`));
    const done = { loading: stillLoading, error: message.error };
    if (message.type === 'columns') {
      patch(message.side, { ...done, columns: message.error ? null : message.columns });
    } else if (message.level === 'databases') {
      patch(message.side, { ...done, databases: message.items });
    } else if (message.level === 'tables') {
      patch(message.side, { ...done, tables: message.items });
    } else {
      const state = patch(message.side, { ...done, schemas: message.items });
      const schema = state.schema ?? autoSchema(message.items);
      if (schema && !state.schema) listOptions(message.side, 'tables', patch(message.side, { schema }));
    }
  };

  return { sides, chooseConnection, choose, receive };
}

export function CompareView() {
  const [connections, setConnections] = useState<readonly CompareConnection[]>([]);
  const pickers = usePickers(connections);
  const { sides } = pickers;
  const [keyColumns, setKeyColumns] = useState<string[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<CompareResultView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [script, setScript] = useState<{ busy: boolean; ok: boolean; message: string } | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const handler = useRef<(message: CompareHostMessage) => void>(() => undefined);
  handler.current = (message) => {
    switch (message.type) {
      case 'init':
        setConnections(message.connections);
        if (message.source) {
          const { connectionId, ...rest } = message.source;
          pickers.chooseConnection('source', connectionId, rest);
          pickers.chooseConnection('target', connectionId, { ...rest, table: '' });
        }
        return;
      case 'options':
      case 'columns':
        return pickers.receive(message);
      case 'progress':
        return setProgress({ sourceRows: message.sourceRows, targetRows: message.targetRows });
      case 'result':
        setProgress(null);
        setCancelling(false);
        return setResult(message.result);
      case 'compareError':
        setProgress(null);
        setCancelling(false);
        return setError(message.error);
      case 'scriptStatus':
        return setScript({ busy: false, ok: message.ok, message: message.message });
    }
  };
  useMessages<CompareHostMessage>((message) => handler.current(message));

  // Reset the key and column choice to the defaults whenever either table changes.
  useEffect(() => {
    const s = sides.source.columns;
    const t = sides.target.columns;
    const keys = s && t ? defaultKeys(s, t) : [];
    setKeyColumns(keys);
    setColumns(s && t ? commonColumns(s, t).filter((c) => !keys.includes(c)) : []);
  }, [sides.source.columns, sides.target.columns]);

  const common = useMemo(
    () => (sides.source.columns && sides.target.columns ? commonColumns(sides.source.columns, sides.target.columns) : []),
    [sides.source.columns, sides.target.columns],
  );
  const dialectOf = (side: SideState) => connections.find((c) => c.id === side.connectionId)?.dialect;
  const crossDialect = Boolean(dialectOf(sides.source) && dialectOf(sides.target) && dialectOf(sides.source) !== dialectOf(sides.target));
  const source = selectionOf(sides.source);
  const target = selectionOf(sides.target);
  const running = progress !== null;
  const ready = Boolean(source && target && sides.source.columns && sides.target.columns && keyColumns.length);

  const run = () => {
    if (!source || !target) return;
    setError(null);
    setResult(null);
    setScript(null);
    setProgress({ sourceRows: 0, targetRows: 0 });
    send({ type: 'compare', source, target, keyColumns, columns });
  };

  return (
    <Stack gap={0} h="100%">
      <Box p="sm" style={{ flexShrink: 0, borderBottom: '1px solid var(--vscode-panel-border)' }}>
        <SimpleGrid cols={2} spacing="md">
          {(['source', 'target'] as const).map((side) => (
            <TablePicker
              key={side}
              title={side === 'source' ? 'Source (the data to copy)' : 'Target (the table to change)'}
              side={sides[side]}
              connections={connections}
              disabled={running}
              onConnection={(id) => pickers.chooseConnection(side, id)}
              onLevel={(level, value) => pickers.choose(side, level, value)}
            />
          ))}
        </SimpleGrid>
        <SimpleGrid cols={2} spacing="md" mt="sm">
          <MultiSelect
            size="xs"
            label="Key columns"
            description="Match rows between the tables; defaults to the source primary key"
            data={common}
            value={keyColumns}
            onChange={(keys) => {
              setKeyColumns(keys);
              setColumns((cols) => cols.filter((c) => !keys.includes(c)));
            }}
            searchable
            disabled={running || common.length === 0}
          />
          <MultiSelect
            size="xs"
            label="Columns to compare"
            description="Columns in both tables; binary columns cannot be compared"
            data={common.filter((c) => !keyColumns.includes(c))}
            value={columns}
            onChange={setColumns}
            searchable
            clearable
            disabled={running || common.length === 0}
          />
        </SimpleGrid>
        <Group mt="sm" gap="xs">
          <Button size="compact-sm" leftSection={<IconArrowsDiff size={14} />} disabled={!ready || running} onClick={run}>
            Compare
          </Button>
          {running && (
            <>
              <Loader size={14} />
              <Text size="sm">
                Comparing… {formatCount(progress.sourceRows)} source and {formatCount(progress.targetRows)} target rows read
              </Text>
              <Button
                size="compact-sm"
                variant="default"
                leftSection={<IconPlayerStop size={14} />}
                loading={cancelling}
                onClick={() => {
                  setCancelling(true);
                  send({ type: 'cancel' });
                }}
              >
                Cancel
              </Button>
            </>
          )}
          {!running && sides.source.columns && sides.target.columns && keyColumns.length === 0 && (
            <Text size="xs" c="dimmed">Choose the key columns that identify a row in both tables.</Text>
          )}
          {crossDialect && (
            <Text size="xs" c="dimmed">Different kinds of database: differences can be viewed, but no sync script can be made.</Text>
          )}
        </Group>
      </Box>
      {error && (
        <Alert color="red" variant="light" radius={0} icon={<IconAlertCircle size={18} />} title="Compare failed">
          <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{error}</Text>
        </Alert>
      )}
      {script && !script.busy && (
        <Alert color={script.ok ? 'blue' : 'red'} variant="light" radius={0} withCloseButton onClose={() => setScript(null)} p="xs">
          <Text size="xs">{script.message}</Text>
        </Alert>
      )}
      {result ? (
        <CompareResults
          key={`${result.durationMs}:${result.counts.sourceRows}`}
          result={result}
          scriptBusy={Boolean(script?.busy)}
          onGenerateScript={() => {
            setScript({ busy: true, ok: true, message: '' });
            send({ type: 'generateScript' });
          }}
        />
      ) : (
        !running && !error && (
          <Text size="sm" c="dimmed" p="md">
            Choose two tables and press Compare. Rows are matched by the key columns; nothing is changed until you run the sync script yourself.
          </Text>
        )
      )}
    </Stack>
  );
}
