import { Badge, Group, NumberInput, Select, Tooltip } from '@mantine/core';
import { useInterval } from '@mantine/hooks';
import { IconClockPlay } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { post } from '../../vscode';

export interface AutoRefreshProps {
  /** From the host: the last run may be re-run (it only read, and a rerun is wired up). */
  readonly available: boolean;
  readonly reason: string | null;
  readonly running: boolean;
  /** Increases each time a run finishes; `failed` says whether that run failed. */
  readonly runCount: number;
  readonly failed: boolean;
  /** Tells the results view why auto-refresh stopped by itself. */
  readonly onStopped: (message: string) => void;
}

const PRESETS = [
  { value: 'off', label: 'Off' },
  { value: '5', label: 'Every 5 s' },
  { value: '10', label: 'Every 10 s' },
  { value: '30', label: 'Every 30 s' },
  { value: '60', label: 'Every 60 s' },
  { value: 'custom', label: 'Custom…' },
];
const MIN_SECONDS = 2;
const MAX_SECONDS = 3600;

/**
 * Re-runs the last run on a timer. The countdown pauses while a run is going, and refreshing
 * stops when a run fails or the host says the run may not be repeated (it changed data).
 */
export function AutoRefreshControl({ available, reason, running, runCount, failed, onStopped }: AutoRefreshProps) {
  const [choice, setChoice] = useState('off');
  const [custom, setCustom] = useState(15);
  const [remaining, setRemaining] = useState(0);
  const seconds = choice === 'off' ? null : choice === 'custom' ? custom : Number(choice);
  const active = seconds !== null && available;

  // useInterval calls the latest closure, so `remaining` is current here.
  const tick = useInterval(() => {
    if (remaining > 1) {
      setRemaining(remaining - 1);
      return;
    }
    // The host skips the request if a run is still going, and re-checks that it only reads.
    post({ type: 'rerunQuery' });
    setRemaining(seconds ?? 0);
  }, 1000);

  // Count down only while on and idle; a run in progress pauses the timer.
  useEffect(() => {
    if (active && !running) tick.start();
    else tick.stop();
    return tick.stop;
  }, [active, running, seconds]);

  // Each finished run restarts the countdown; a failed one ends auto-refresh.
  useEffect(() => {
    if (seconds === null) return;
    if (failed) {
      setChoice('off');
      onStopped('Auto-refresh stopped because the query failed.');
    } else {
      setRemaining(seconds);
    }
  }, [runCount]);

  useEffect(() => {
    if (!available && seconds !== null) {
      setChoice('off');
      if (reason) onStopped(`Auto-refresh stopped. ${reason}`);
    }
  }, [available]);

  const pick = (value: string | null) => {
    const next = value ?? 'off';
    setChoice(next);
    const s = next === 'off' ? 0 : next === 'custom' ? custom : Number(next);
    setRemaining(s);
  };

  return (
    <Group gap={6} wrap="nowrap">
      <Tooltip label={reason ?? 'Re-run the last query on a timer'} disabled={available && !reason} multiline maw={280}>
        <Select
          size="xs"
          w={120}
          data={PRESETS}
          value={choice}
          onChange={pick}
          allowDeselect={false}
          disabled={!available}
          leftSection={<IconClockPlay size={14} />}
          aria-label="Auto-refresh"
          comboboxProps={{ withinPortal: true }}
        />
      </Tooltip>
      {choice === 'custom' && (
        <NumberInput
          size="xs"
          w={90}
          min={MIN_SECONDS}
          max={MAX_SECONDS}
          suffix=" s"
          value={custom}
          aria-label="Refresh every N seconds"
          onChange={(v) => {
            const n = Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(Number(v) || MIN_SECONDS)));
            setCustom(n);
            setRemaining(n);
          }}
        />
      )}
      {active && (
        <Badge variant="light" color={running ? 'gray' : 'blue'} style={{ textTransform: 'none' }}>
          {running ? 'Refreshing…' : `Next in ${remaining} s`}
        </Badge>
      )}
    </Group>
  );
}
