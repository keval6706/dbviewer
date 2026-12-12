import { ActionIcon, Alert, Badge, Box, Group, Loader, NumberInput, Stack, Tabs, Text, Tooltip } from '@mantine/core';
import { IconAlertCircle, IconPlayerPause, IconPlayerPlay, IconRefresh } from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';
import { isFileDialect } from '../../../src/shared/dialects';
import type { MonitorHostMessage, MonitorTab, MonitorWebviewMessage, SessionAction } from '../../../src/shared/monitorProtocol';
import { postMessage, useMessages } from '../../vscode';
import { timeOf } from './format';
import { LocksTab } from './LocksTab';
import { ServerTab, SqliteTab } from './ServerTab';
import { SessionsTab } from './SessionsTab';

type Init = Extract<MonitorHostMessage, { type: 'init' }>;
type Data<T extends MonitorHostMessage['type']> = Extract<MonitorHostMessage, { type: T }> | null;

interface State {
  readonly init: Init | null;
  readonly sessions: Data<'sessions'>;
  readonly locks: Data<'locks'>;
  readonly server: Data<'server'>;
  readonly file: Data<'file'>;
  readonly integrity: Data<'integrity'>;
  readonly errors: Partial<Record<MonitorTab, string>>;
  readonly notice: { readonly ok: boolean; readonly message: string } | null;
  readonly disconnected: boolean;
}

const EMPTY: State = { init: null, sessions: null, locks: null, server: null, file: null, integrity: null, errors: {}, notice: null, disconnected: false };

function send(message: MonitorWebviewMessage): void {
  postMessage(message);
}

function reduce(state: State, m: MonitorHostMessage): State {
  const clear = (tab: MonitorTab) => ({ ...state.errors, [tab]: undefined });
  switch (m.type) {
    case 'init':
      return { ...EMPTY, init: m };
    case 'sessions':
      return { ...state, sessions: m, errors: clear('sessions'), disconnected: false };
    case 'locks':
      return { ...state, locks: m, errors: clear('locks'), disconnected: false };
    case 'server':
      return { ...state, server: m, errors: clear('server'), disconnected: false };
    case 'file':
      return { ...state, file: m, errors: clear('file') };
    case 'integrity':
      return { ...state, integrity: m };
    case 'error':
      return { ...state, errors: { ...state.errors, [m.tab]: m.message } };
    case 'actionResult':
      return { ...state, notice: { ok: m.ok, message: m.message } };
    case 'disconnected':
      return { ...state, disconnected: true };
  }
}

function refreshTab(tab: MonitorTab): void {
  send({ type: 'refresh', tab });
  // The Locks tab labels sessions with their user and query, so keep the session list current too.
  if (tab === 'locks') send({ type: 'refresh', tab: 'sessions' });
}

function useAutoRefresh(tab: MonitorTab, seconds: number, paused: boolean, ready: boolean): void {
  const latest = useRef({ tab, paused });
  latest.current = { tab, paused };
  useEffect(() => {
    if (!ready) return undefined;
    refreshTab(tab);
    return undefined;
  }, [tab, ready]);
  useEffect(() => {
    if (!ready || paused) return undefined;
    const id = window.setInterval(() => {
      if (!document.hidden && !latest.current.paused) refreshTab(latest.current.tab);
    }, Math.max(1, seconds) * 1000);
    return () => window.clearInterval(id);
  }, [seconds, paused, ready]);
}

export function MonitorView() {
  const [state, setState] = useState<State>(EMPTY);
  const [tab, setTab] = useState<MonitorTab>('sessions');
  const [seconds, setSeconds] = useState(5);
  const [paused, setPaused] = useState(false);
  const [checking, setChecking] = useState(false);
  const init = state.init;

  useMessages<MonitorHostMessage>((m) => {
    setState((s) => reduce(s, m));
    if (m.type === 'init') {
      setSeconds(m.refreshSeconds);
      setTab(m.dialect === 'sqlite' ? 'file' : 'sessions');
    }
    if (m.type === 'integrity') setChecking(false);
    if (m.type === 'disconnected') setPaused(true);
  });
  useAutoRefresh(tab, seconds, paused || init?.dialect === 'sqlite', init !== null);

  if (!init) {
    return (
      <Stack align="center" justify="center" h="100%">
        <Loader size="sm" />
      </Stack>
    );
  }

  const updated = { sessions: state.sessions?.at, locks: state.locks?.at, server: state.server?.at, file: state.file?.at }[tab] ?? '';
  const error = state.errors[tab];
  const onAction = (action: SessionAction, id: number) => send({ type: 'sessionAction', action, id });

  return (
    <Stack gap={0} h="100%">
      <Group gap="xs" px="sm" py={6} className="toolbar" wrap="nowrap">
        <Text size="sm" fw={600}>{init.connectionName}</Text>
        {init.database && <Text size="sm" c="dimmed">{init.database}</Text>}
        {init.environment === 'production' && <Badge color="red">Production</Badge>}
        {init.environment === 'staging' && <Badge color="yellow">Staging</Badge>}
        {init.readOnly && <Badge variant="outline">Read-only</Badge>}
        <Box style={{ flex: 1 }} />
        {updated && <Text size="xs" c="dimmed">Updated {timeOf(updated)}</Text>}
        {init.dialect !== 'sqlite' && (
          <>
            <NumberInput
              size="xs"
              w={90}
              min={1}
              max={3600}
              suffix=" s"
              value={seconds}
              onChange={(v) => typeof v === 'number' && v >= 1 && setSeconds(v)}
              aria-label="Refresh every"
              title="Refresh every N seconds"
            />
            <Tooltip label={paused ? 'Resume auto-refresh' : 'Pause auto-refresh'}>
              <ActionIcon variant="default" aria-label={paused ? 'Resume' : 'Pause'} onClick={() => setPaused((p) => !p)}>
                {paused ? <IconPlayerPlay size={16} /> : <IconPlayerPause size={16} />}
              </ActionIcon>
            </Tooltip>
          </>
        )}
        <Tooltip label="Refresh now">
          <ActionIcon variant="default" aria-label="Refresh now" onClick={() => refreshTab(tab)}>
            <IconRefresh size={16} />
          </ActionIcon>
        </Tooltip>
      </Group>
      {state.disconnected && (
        <Alert color="yellow" variant="light" radius={0} title="Connection closed">
          Auto-refresh is paused. Press Refresh or Resume to reconnect.
        </Alert>
      )}
      {state.notice && (
        <Alert
          color={state.notice.ok ? 'teal' : 'red'}
          variant="light"
          radius={0}
          withCloseButton
          onClose={() => setState((s) => ({ ...s, notice: null }))}
        >
          {state.notice.message}
        </Alert>
      )}
      {error && (
        <Alert color="red" variant="light" radius={0} icon={<IconAlertCircle size={18} />}>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{error}</Text>
        </Alert>
      )}
      <Tabs value={tab} onChange={(v) => v && setTab(v as MonitorTab)} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        <Tabs.List px="xs">
          {init.dialect === 'sqlite' ? (
            <Tabs.Tab value="file">File</Tabs.Tab>
          ) : (
            <>
              <Tabs.Tab value="sessions">Sessions{state.sessions ? ` (${state.sessions.sessions.length})` : ''}</Tabs.Tab>
              <Tabs.Tab value="locks">
                Locks / Blocking
                {state.locks?.locks.available && state.locks.locks.edges.length > 0 && (
                  <Badge ml={6} size="xs" color="red">{state.locks.locks.edges.length}</Badge>
                )}
              </Tabs.Tab>
              <Tabs.Tab value="server">Server</Tabs.Tab>
            </>
          )}
        </Tabs.List>
        <Box style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          {tab === 'sessions' && state.sessions && (
            <SessionsTab dialect={init.dialect} sessions={state.sessions.sessions} readOnly={init.readOnly} onAction={onAction} />
          )}
          {tab === 'locks' && state.locks && <LocksTab locks={state.locks.locks} sessions={state.sessions?.sessions ?? []} />}
          {tab === 'server' && state.server && !isFileDialect(init.dialect) && <ServerTab info={state.server.info} dialect={init.dialect} />}
          {tab === 'file' && state.file && (
            <SqliteTab
              info={state.file.info}
              integrity={state.integrity}
              checking={checking}
              onCheck={() => {
                setChecking(true);
                send({ type: 'integrityCheck' });
              }}
            />
          )}
        </Box>
      </Tabs>
    </Stack>
  );
}
