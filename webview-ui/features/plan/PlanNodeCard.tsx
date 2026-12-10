import { ActionIcon, Badge, Box, Group, Paper, Progress, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight, IconFlame, IconAlertTriangle } from '@tabler/icons-react';
import { useState } from 'react';
import { MISESTIMATE_FACTOR, type Plan, type PlanNode, type PlanNodeMetrics } from '../../../src/shared/planProtocol';
import { formatCount, formatFactor, formatMs, formatShare } from './planFormat';

export interface PlanNodeCardProps {
  readonly node: PlanNode;
  readonly plan: Plan;
  readonly collapsed: ReadonlySet<string>;
  readonly onToggle: (id: string) => void;
}

function Figure({ label, value, title }: { readonly label: string; readonly value: string; readonly title?: string }) {
  return (
    <Text size="xs" c="dimmed" title={title} style={{ whiteSpace: 'nowrap' }}>
      {label}{' '}
      <Text span size="xs" c="var(--vscode-foreground)" ff="monospace">
        {value}
      </Text>
    </Text>
  );
}

function Figures({ node, metrics, analyzed }: { readonly node: PlanNode; readonly metrics: PlanNodeMetrics | undefined; readonly analyzed: boolean }) {
  const loops = node.loops !== null && node.loops > 1 ? ` × ${formatCount(node.loops)} loops` : '';
  return (
    <Group gap="md" wrap="wrap">
      {node.estimatedRows !== null && <Figure label="est. rows" value={formatCount(node.estimatedRows)} />}
      {analyzed && node.actualRows !== null && <Figure label="actual rows" value={`${formatCount(node.actualRows)}${loops}`} title="Rows per loop" />}
      {node.estimatedCost !== null && <Figure label="cost" value={formatCount(node.estimatedCost)} />}
      {metrics?.selfTimeMs !== null && metrics?.selfTimeMs !== undefined && (
        <Figure label="self time" value={formatMs(metrics.selfTimeMs)} title={`Total with children: ${formatMs(node.actualTimeMs !== null ? node.actualTimeMs * (node.loops ?? 1) : null)}`} />
      )}
    </Group>
  );
}

function Flags({ metrics, hottest }: { readonly metrics: PlanNodeMetrics | undefined; readonly hottest: boolean }) {
  const misestimated = metrics?.misestimate !== null && metrics?.misestimate !== undefined && metrics.misestimate >= MISESTIMATE_FACTOR;
  return (
    <>
      {hottest && (
        <Badge size="sm" color="red" variant="light" leftSection={<IconFlame size={12} />}>
          Most expensive
        </Badge>
      )}
      {misestimated && metrics?.misestimate && (
        <Tooltip label={metrics.misestimateDirection === 'under' ? 'The planner expected far fewer rows than came back.' : 'The planner expected far more rows than came back.'}>
          <Badge size="sm" color="orange" variant="light" leftSection={<IconAlertTriangle size={12} />}>
            Rows {metrics.misestimateDirection === 'under' ? 'underestimated' : 'overestimated'} {formatFactor(metrics.misestimate)}
          </Badge>
        </Tooltip>
      )}
    </>
  );
}

function Details({ node }: { readonly node: PlanNode }) {
  return (
    <Stack gap={2} mt={4}>
      {node.details.map((d, i) => (
        <Text key={`${d.key}-${i}`} size="xs" ff="monospace" style={{ wordBreak: 'break-word' }}>
          <Text span size="xs" c="dimmed" ff="monospace">
            {d.key}:
          </Text>{' '}
          {d.value}
        </Text>
      ))}
    </Stack>
  );
}

/** One plan operation as a card, with its children indented below it. */
export function PlanNodeCard({ node, plan, collapsed, onToggle }: PlanNodeCardProps) {
  const [showDetails, setShowDetails] = useState(false);
  const metrics = plan.metrics[node.id];
  const hottest = plan.hottestId === node.id && Object.keys(plan.metrics).length > 1;
  const isCollapsed = collapsed.has(node.id);
  const share = metrics?.share ?? null;

  return (
    <Box>
      <Paper
        withBorder
        p="xs"
        radius="sm"
        style={{
          background: 'var(--vscode-editorWidget-background, transparent)',
          borderColor: hottest ? 'var(--vscode-errorForeground)' : undefined,
          borderWidth: hottest ? 2 : undefined,
        }}
      >
        <Group gap={6} wrap="nowrap" align="flex-start">
          <ActionIcon
            size="sm"
            variant="subtle"
            color="gray"
            aria-label={isCollapsed ? 'Expand' : 'Collapse'}
            disabled={node.children.length === 0}
            style={{ visibility: node.children.length ? 'visible' : 'hidden' }}
            onClick={() => onToggle(node.id)}
          >
            {isCollapsed ? <IconChevronRight size={14} /> : <IconChevronDown size={14} />}
          </ActionIcon>
          <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
            <Group gap={6} wrap="wrap">
              <Text fw={600} size="sm" style={{ wordBreak: 'break-word' }}>
                {node.operation}
              </Text>
              {node.relation && (
                <Badge size="sm" variant="outline" color="gray" style={{ textTransform: 'none' }}>
                  {node.relation}
                </Badge>
              )}
              {node.index && (
                <Badge size="sm" variant="light" color="teal" style={{ textTransform: 'none' }}>
                  index {node.index}
                </Badge>
              )}
              <Flags metrics={metrics} hottest={hottest} />
              {isCollapsed && (
                <Text size="xs" c="dimmed">
                  ({node.children.length} hidden)
                </Text>
              )}
            </Group>
            <Figures node={node} metrics={metrics} analyzed={plan.analyzed} />
            {share !== null && (
              <Group gap={6} wrap="nowrap">
                <Progress value={share * 100} size="sm" color={hottest ? 'red' : share > 0.3 ? 'orange' : 'blue'} style={{ flex: 1, maxWidth: 240 }} />
                <Text size="xs" c="dimmed">
                  {formatShare(share)} of {plan.analyzed && metrics?.selfTimeMs !== null ? 'time' : 'cost'}
                </Text>
              </Group>
            )}
            {node.details.length > 0 && (
              <UnstyledButton onClick={() => setShowDetails((v) => !v)}>
                <Text size="xs" c="var(--vscode-textLink-foreground)">
                  {showDetails ? 'Hide details' : `Details (${node.details.length})`}
                </Text>
              </UnstyledButton>
            )}
            {showDetails && <Details node={node} />}
          </Stack>
        </Group>
      </Paper>
      {!isCollapsed && node.children.length > 0 && (
        <Stack gap={6} mt={6} pl="md" ml={10} style={{ borderLeft: '1px solid var(--vscode-panel-border)' }}>
          {node.children.map((child) => (
            <PlanNodeCard key={child.id} node={child} plan={plan} collapsed={collapsed} onToggle={onToggle} />
          ))}
        </Stack>
      )}
    </Box>
  );
}
