import { Alert, Badge, Button, Code, Group, JsonInput, Modal, ScrollArea, Stack, Tabs, Text } from '@mantine/core';
import { JsonViewer } from '@mantine/code-highlight';
import { IconAlertCircle, IconBinaryTree, IconPencil } from '@tabler/icons-react';
import { useState } from 'react';
import { parseJson } from './jsonText';

export interface JsonViewerDialogProps {
  readonly opened: boolean;
  /** Column name, shown in the title. */
  readonly title: string;
  readonly dataType?: string;
  /** The cell's JSON text. */
  readonly text: string;
  /** When set, an Edit tab lets the user change the value; called with the new JSON text. */
  readonly onSave?: (text: string) => void;
  readonly onClose: () => void;
}

/** Colorful, collapsible view of a JSON cell, with an optional editor. */
export function JsonViewerDialog(props: JsonViewerDialogProps) {
  return (
    <Modal
      opened={props.opened}
      onClose={props.onClose}
      size="xl"
      title={
        <Group gap="xs">
          <Text fw={600}>{props.title}</Text>
          {props.dataType && (
            <Badge variant="light" color="gray" size="sm" style={{ textTransform: 'none' }}>
              {props.dataType}
            </Badge>
          )}
        </Group>
      }
    >
      {/* Mounted only while open, so each opening starts on the current value. */}
      {props.opened && <JsonViewerBody {...props} />}
    </Modal>
  );
}

function JsonViewerBody({ text, onSave, onClose }: JsonViewerDialogProps) {
  const [tab, setTab] = useState<string | null>('view');
  const [draft, setDraft] = useState(() => {
    const parsed = parseJson(text);
    return parsed ? JSON.stringify(parsed.value, null, 2) : text;
  });
  const parsed = parseJson(text);
  const draftValid = parseJson(draft) !== undefined;

  return (
    <Tabs value={tab} onChange={setTab} keepMounted={false}>
      <Tabs.List mb="sm">
        <Tabs.Tab value="view" leftSection={<IconBinaryTree size={14} />}>
          Viewer
        </Tabs.Tab>
        {onSave && (
          <Tabs.Tab value="edit" leftSection={<IconPencil size={14} />}>
            Edit
          </Tabs.Tab>
        )}
      </Tabs.List>

      <Tabs.Panel value="view">
        {parsed ? (
          <ScrollArea.Autosize mah="65vh" type="auto">
            <JsonViewer
              value={parsed.value}
              defaultExpandDepth={2}
              withControls
              withCopyButton
              withCopy
              withTypes
              withSize
              withChevrons
              withLineNumbers
              collapseStringsAfterLength={200}
              groupArraysAfterLength={100}
              fontSize="var(--vscode-editor-font-size)"
              className="json-viewer"
            />
          </ScrollArea.Autosize>
        ) : (
          <Stack gap="sm">
            <Alert color="yellow" variant="light" icon={<IconAlertCircle size={16} />}>
              This value is not valid JSON, so it is shown as plain text.
            </Alert>
            <Code block>{text}</Code>
          </Stack>
        )}
      </Tabs.Panel>

      {onSave && (
        <Tabs.Panel value="edit">
          <Stack gap="sm">
            <JsonInput
              value={draft}
              onChange={setDraft}
              autosize
              minRows={10}
              maxRows={24}
              formatOnBlur
              validationError="Invalid JSON"
              styles={{ input: { fontFamily: 'var(--vscode-editor-font-family)' } }}
              data-autofocus
            />
            <Group justify="space-between">
              <Button
                variant="default"
                size="compact-sm"
                disabled={!draftValid}
                onClick={() => setDraft(JSON.stringify(JSON.parse(draft), null, 2))}
              >
                Format
              </Button>
              <Group gap="sm">
                <Button variant="default" onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  disabled={!draftValid}
                  onClick={() => {
                    // Store compact JSON, as databases usually do.
                    onSave?.(JSON.stringify(JSON.parse(draft)));
                  }}
                >
                  Apply
                </Button>
              </Group>
            </Group>
            <Text size="xs" c="dimmed">
              Nothing is written to the database until you choose Review &amp; save.
            </Text>
          </Stack>
        </Tabs.Panel>
      )}
    </Tabs>
  );
}
