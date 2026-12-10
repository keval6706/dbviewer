import { Alert, Button, Code, Group, Modal, ScrollArea, Stack, Text } from '@mantine/core';
import { IconAlertCircle, IconRefresh } from '@tabler/icons-react';

export interface PreviewDialogProps {
  readonly opened: boolean;
  readonly statements: readonly string[];
  readonly error: string | null;
  readonly busy: boolean;
  readonly onApply: () => void;
  readonly onCancel: () => void;
  /** Discards the pending changes and reloads the rows; offered after a failed save. */
  readonly onReload?: () => void;
}

/** Shows the exact SQL that will run, in one transaction, before anything is saved. */
export function PreviewDialog({ opened, statements, error, busy, onApply, onCancel, onReload }: PreviewDialogProps) {
  const count = statements.length;
  return (
    <Modal
      opened={opened}
      onClose={onCancel}
      closeOnClickOutside={!busy}
      closeOnEscape={!busy}
      withCloseButton={!busy}
      size="xl"
      title={<Text fw={600}>Review changes</Text>}
    >
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {count === 1 ? '1 statement' : `${count} statements`} will run in one transaction. If any of them fails, nothing is saved.
        </Text>
        {count > 0 && (
          <ScrollArea.Autosize mah="50vh" type="auto">
            <Code block>{statements.join(';\n') + ';'}</Code>
          </ScrollArea.Autosize>
        )}
        {error && (
          <Alert color="red" variant="light" icon={<IconAlertCircle size={18} />} title="Nothing was saved">
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
              {error}
            </Text>
            {onReload && (
              <Button mt="sm" size="compact-sm" variant="default" leftSection={<IconRefresh size={14} />} onClick={onReload} disabled={busy}>
                Discard my changes and reload
              </Button>
            )}
          </Alert>
        )}
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onCancel} disabled={busy}>
            Back to editing
          </Button>
          <Button onClick={onApply} loading={busy} disabled={count === 0} data-autofocus>
            Apply changes
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
