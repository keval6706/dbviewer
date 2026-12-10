import { ActionIcon, Button, Menu, Tooltip } from '@mantine/core';
import { IconBraces, IconChevronDown, IconDownload, IconFileSpreadsheet, IconTable } from '@tabler/icons-react';
import type { ExportFormat } from '../src/shared/protocol';

export interface ExportMenuProps {
  readonly disabled?: boolean;
  readonly onExport: (format: ExportFormat) => void;
  /** Show an icon button instead of a labelled one, for crowded toolbars. */
  readonly compact?: boolean;
}

export function ExportMenu({ disabled, onExport, compact }: ExportMenuProps) {
  return (
    <Menu position="bottom-end" shadow="md" withinPortal>
      <Menu.Target>
        {compact ? (
          <Tooltip label="Export">
            <ActionIcon variant="subtle" aria-label="Export" disabled={disabled}>
              <IconDownload size={16} />
            </ActionIcon>
          </Tooltip>
        ) : (
        <Button
          size="compact-sm"
          variant="default"
          disabled={disabled}
          leftSection={<IconDownload size={14} />}
          rightSection={<IconChevronDown size={12} />}
        >
          Export
        </Button>
        )}
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item leftSection={<IconFileSpreadsheet size={14} />} onClick={() => onExport('csv')}>
          CSV file
        </Menu.Item>
        <Menu.Item leftSection={<IconBraces size={14} />} onClick={() => onExport('json')}>
          JSON file
        </Menu.Item>
        <Menu.Item leftSection={<IconTable size={14} />} onClick={() => onExport('xlsx')}>
          Excel file
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
