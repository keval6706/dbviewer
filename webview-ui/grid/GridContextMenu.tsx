import { Menu } from '@mantine/core';
import { IconClipboardCopy, IconColumns } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { COPY_FORMATS, type CopyFormat } from './copyFormats';
import type { CellPos, CellRange } from './selection';

/** An extra context-menu entry supplied by the grid's consumer (e.g. "Set NULL" in the table editor). */
export interface GridMenuItem {
  readonly key: string;
  readonly label: string;
  readonly onClick: () => void;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  /** Mantine color, e.g. 'red' for destructive actions. */
  readonly color?: string;
  /** Draw a divider above this item. */
  readonly dividerBefore?: boolean;
  /** Keyboard shortcut hint shown on the right, e.g. "⌘D". */
  readonly shortcut?: string;
}

/** What the context menu was opened on, passed to the consumer's `contextMenuItems`. */
export interface GridMenuContext {
  /** Selected rectangle (row and column indexes into the grid's rows and columns). */
  readonly range: CellRange;
  /** The active cell (where the selection started). */
  readonly active: CellPos;
  /** Names of the selected columns, left to right. */
  readonly columns: readonly string[];
}

export interface GridContextMenuProps {
  readonly context: GridMenuContext | null;
  readonly onCopy: (format: CopyFormat) => void;
  readonly onCopyColumnNames: () => void;
  readonly extraItems?: readonly GridMenuItem[];
}

/** Dropdown of the grid's right-click menu; rendered inside a Mantine <Menu>. */
export function GridContextMenuDropdown({ context, onCopy, onCopyColumnNames, extraItems }: GridContextMenuProps) {
  if (!context) return <Menu.Dropdown />;
  const columnLabel = context.columns.length === 1 ? 'Copy column name' : 'Copy column names';
  return (
    <Menu.Dropdown>
      <Menu.Item leftSection={<IconClipboardCopy size={14} />} rightSection={<span className="menu-shortcut">{modKey()}C</span>} onClick={() => onCopy('tsv')}>
        Copy
      </Menu.Item>
      <Menu.Sub>
        <Menu.Sub.Target>
          <Menu.Sub.Item>Copy As</Menu.Sub.Item>
        </Menu.Sub.Target>
        <Menu.Sub.Dropdown>
          {COPY_FORMATS.map(({ format, label }) => (
            <Menu.Item key={format} onClick={() => onCopy(format)}>
              {label}
            </Menu.Item>
          ))}
        </Menu.Sub.Dropdown>
      </Menu.Sub>
      <Menu.Item leftSection={<IconColumns size={14} />} onClick={onCopyColumnNames}>
        {columnLabel}
      </Menu.Item>
      {extraItems && extraItems.length > 0 && <Menu.Divider />}
      {extraItems?.map((item) => [
        item.dividerBefore ? <Menu.Divider key={`${item.key}-divider`} /> : null,
        <Menu.Item
          key={item.key}
          leftSection={item.icon}
          rightSection={item.shortcut ? <span className="menu-shortcut">{item.shortcut}</span> : undefined}
          color={item.color}
          disabled={item.disabled}
          onClick={item.onClick}
        >
          {item.label}
        </Menu.Item>,
      ])}
    </Menu.Dropdown>
  );
}

/** "⌘" on macOS, "Ctrl+" elsewhere, for shortcut hints. */
export function modKey(): string {
  return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl+';
}
