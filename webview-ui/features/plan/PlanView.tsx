import { Alert, Badge, Box, Button, Code, Group, Loader, ScrollArea, Stack, Tabs, Text } from '@mantine/core';
import { JsonViewer } from '@mantine/code-highlight';
import { IconAlertCircle, IconArrowsMaximize, IconArrowsMinimize, IconBinaryTree, IconCode, IconInfoCircle, IconPlayerStop, IconRefresh } from '@tabler/icons-react';
import { useState } from 'react';
import type { Plan, PlanHostMessage, PlanNode, PlanWebviewMessage } from '../../../src/shared/planProtocol';
import { postMessage, useMessages } from '../../vscode';
import { PlanNodeCard } from './PlanNodeCard';
import { formatMs } from './planFormat';

const send = (message: PlanWebviewMessage) => postMessage(message);

function parentIds(node: PlanNode): string[] {
  return node.children.length ? [node.id, ...node.children.flatMap(parentIds)] : [];
}

function RawPlan({ plan }: { readonly plan: Plan }) {
  if (plan.rawFormat === 'json') {
    try {
      return (
        <JsonViewer value={JSON.parse(plan.raw)} defaultExpandDepth={4} withControls withCopyButton withCopy withTypes withChevrons withLineNumbers fontSize="var(--vscode-editor-font-size)" className="json-viewer" />
      );
    } catch {
      // Fall through to plain text.
    }
  }
  return <Code block>{plan.raw}</Code>;
}

function PlanSummary({ plan }: { readonly plan: Plan }) {
  return (
    <Group gap={6} wrap="nowrap">
      <Badge variant="light" color={plan.analyzed ? 'grape' : 'blue'}>
        {plan.analyzed ? 'Explain analyze' : 'Explain'}
      </Badge>
      {plan.planningTimeMs !== null && <Text size="sm">Planning {formatMs(plan.planningTimeMs)}</Text>}
      {plan.executionTimeMs !== null && <Text size="sm">· Execution {formatMs(plan.executionTimeMs)}</Text>}
    </Group>
  );
}

function PlanBody({ plan }: { readonly plan: Plan }) {
  const [tab, setTab] = useState<string | null>('plan');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Tabs value={tab} onChange={setTab} keepMounted={false} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <Tabs.List px="xs">
        <Tabs.Tab value="plan" size="xs" leftSection={<IconBinaryTree size={14} />}>
          Plan
        </Tabs.Tab>
        <Tabs.Tab value="raw" size="xs" leftSection={<IconCode size={14} />}>
          Raw
        </Tabs.Tab>
        <Box style={{ flex: 1 }} />
        {tab === 'plan' && (
          <Group gap={4} pr="xs">
            <Button size="compact-xs" variant="subtle" leftSection={<IconArrowsMaximize size={12} />} onClick={() => setCollapsed(new Set())}>
              Expand all
            </Button>
            <Button size="compact-xs" variant="subtle" leftSection={<IconArrowsMinimize size={12} />} onClick={() => setCollapsed(new Set(parentIds(plan.root).filter((id) => id !== plan.root.id)))}>
              Collapse all
            </Button>
          </Group>
        )}
      </Tabs.List>
      <ScrollArea style={{ flex: 1 }} type="auto">
        <Box p="sm">
          {tab === 'plan' ? <PlanNodeCard node={plan.root} plan={plan} collapsed={collapsed} onToggle={toggle} /> : <RawPlan plan={plan} />}
        </Box>
      </ScrollArea>
    </Tabs>
  );
}

export function PlanView() {
  const [state, setState] = useState<PlanHostMessage | null>(null);
  useMessages<PlanHostMessage>((message) => {
    if (message.type === 'plan' || message.type === 'planLoading' || message.type === 'planError') setState(message);
  });

  if (!state) {
    return (
      <Stack align="center" justify="center" h="100%">
        <Loader size="sm" />
      </Stack>
    );
  }
  const loading = state.type === 'planLoading';
  const sql = state.type === 'plan' ? state.plan.sql : state.sql;

  return (
    <Stack gap={0} h="100%">
      <Group gap="xs" px="sm" py={6} className="toolbar" wrap="nowrap">
        {loading ? (
          <Group gap={8} wrap="nowrap">
            <Loader size={14} />
            <Text size="sm">{state.analyze ? 'Running EXPLAIN ANALYZE…' : 'Explaining…'}</Text>
            <Button size="compact-sm" variant="default" color="red" leftSection={<IconPlayerStop size={14} />} onClick={() => send({ type: 'cancel' })}>
              Cancel
            </Button>
          </Group>
        ) : state.type === 'plan' ? (
          <PlanSummary plan={state.plan} />
        ) : null}
        <Box style={{ flex: 1 }} />
        <Button size="compact-sm" variant="default" leftSection={<IconRefresh size={14} />} disabled={loading} onClick={() => send({ type: 'refresh' })}>
          Refresh
        </Button>
      </Group>
      <Text size="xs" ff="monospace" c="dimmed" px="sm" py={4} lineClamp={2} title={sql} style={{ borderBottom: '1px solid var(--vscode-panel-border)' }}>
        {sql}
      </Text>
      {state.type === 'planError' && (
        <Alert color="red" variant="light" radius={0} icon={<IconAlertCircle size={18} />} title="Could not explain this statement">
          <Text size="sm" ff="monospace" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {state.error}
          </Text>
        </Alert>
      )}
      {state.type === 'plan' &&
        state.plan.notes.map((note) => (
          <Alert key={note} color="blue" variant="light" radius={0} icon={<IconInfoCircle size={16} />} py={6}>
            <Text size="sm">{note}</Text>
          </Alert>
        ))}
      {state.type === 'plan' && <PlanBody key={state.plan.explainSql + state.plan.raw.length} plan={state.plan} />}
    </Stack>
  );
}
