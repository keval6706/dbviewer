import { Group, Select, Text, Tooltip } from '@mantine/core';
import { IconClock, IconPlayerPause } from '@tabler/icons-react';
import { useEffect, useRef } from 'react';

export const AUTO_REFRESH_CHOICES = [0, 5, 10, 30, 60] as const;
export type AutoRefreshSeconds = (typeof AUTO_REFRESH_CHOICES)[number];

const TICK_MS = 1_000;

export interface AutoRefreshOptions {
  readonly seconds: AutoRefreshSeconds;
  /** Why refreshing is paused (unsaved edits, a load in progress, an open editor), or null. */
  readonly pausedReason: string | null;
  /** When the current page arrived (ms since epoch). */
  readonly lastLoadedAt: number;
  readonly reload: () => void;
}

/**
 * Reloads on a timer. A 1s tick reads the latest options from a ref, so a pause or a manual
 * reload simply moves the next refresh, and a failing load is retried no faster than the interval.
 */
export function useAutoRefresh(options: AutoRefreshOptions): void {
  const latest = useRef(options);
  latest.current = options;
  const lastAttempt = useRef(0);

  useEffect(() => {
    if (options.seconds === 0) return undefined;
    const id = window.setInterval(() => {
      const { seconds, pausedReason, lastLoadedAt, reload } = latest.current;
      if (seconds === 0 || pausedReason !== null || document.hidden) return;
      const now = Date.now();
      if (now - Math.max(lastLoadedAt, lastAttempt.current) >= seconds * 1000) {
        lastAttempt.current = now;
        reload();
      }
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [options.seconds]);
}

export interface AutoRefreshControlProps {
  readonly seconds: AutoRefreshSeconds;
  readonly onChange: (seconds: AutoRefreshSeconds) => void;
  readonly pausedReason: string | null;
  readonly lastLoadedAt: number;
}

const DATA = AUTO_REFRESH_CHOICES.map((s) => ({ value: String(s), label: s === 0 ? 'Off' : `${s}s` }));

/** Toolbar control: refresh interval, paused state and when the page was last loaded. */
export function AutoRefreshControl({ seconds, onChange, pausedReason, lastLoadedAt }: AutoRefreshControlProps) {
  const loaded = lastLoadedAt ? new Date(lastLoadedAt).toLocaleTimeString() : '';
  return (
    <Group gap={4} wrap="nowrap">
      {/* A title, not a Tooltip: a tooltip would cover the open dropdown. */}
      <Select
          size="xs"
          w={80}
          aria-label="Auto-refresh interval"
          title="Reload this page automatically"
          leftSection={<IconClock size={14} />}
          data={DATA}
          value={String(seconds)}
          allowDeselect={false}
          onChange={(value) => {
            const next = Number(value);
            onChange((AUTO_REFRESH_CHOICES as readonly number[]).includes(next) ? (next as AutoRefreshSeconds) : 0);
          }}
          comboboxProps={{ withinPortal: true }}
        />
      {seconds > 0 && pausedReason && (
        <Tooltip label={`Auto-refresh paused: ${pausedReason}`} multiline maw={280}>
          <IconPlayerPause size={14} aria-label="Auto-refresh paused" />
        </Tooltip>
      )}
      {loaded && (
        <Text size="xs" c="dimmed" title="When this page was last loaded">
          {loaded}
        </Text>
      )}
    </Group>
  );
}
