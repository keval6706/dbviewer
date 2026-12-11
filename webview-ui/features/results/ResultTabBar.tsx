import { ActionIcon, Badge, Group, Menu, Tabs, TextInput } from '@mantine/core';
import { IconDots, IconMessage, IconPencil, IconPin, IconPinnedOff, IconX } from '@tabler/icons-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { CloseResultTabsMode, ResultTabData } from '../../../src/shared/protocol';
import { MESSAGES_TAB } from './resultsState';

export interface ResultTabBarProps {
  readonly tabs: readonly ResultTabData[];
  readonly active: string;
  readonly messageCount: number;
  readonly hasError: boolean;
  readonly onActivate: (id: string) => void;
  readonly onPin: (id: string, pinned: boolean) => void;
  readonly onRename: (id: string, title: string) => void;
  readonly onClose: (mode: CloseResultTabsMode, id: string) => void;
}

interface TabTitleProps {
  readonly tab: ResultTabData;
  readonly editing: boolean;
  readonly onStartEdit: () => void;
  readonly onFinishEdit: (title: string | null) => void;
}

/** The tab's title; double-click to rename inline (Enter saves, Escape cancels). */
function TabTitle({ tab, editing, onStartEdit, onFinishEdit }: TabTitleProps) {
  const [draft, setDraft] = useState(tab.title);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!editing) return;
    setDraft(tab.title);
    // After the tab menu (if that started the edit) has closed and handed focus back.
    const timer = setTimeout(() => input.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [editing]);
  if (!editing) {
    return (
      <span
        onDoubleClick={(event) => {
          event.stopPropagation();
          onStartEdit();
        }}
        title={`${tab.result.sql}\n\nDouble-click to rename`}
      >
        {tab.title}
      </span>
    );
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Keep arrow keys and Space from reaching the tab list.
    event.stopPropagation();
    if (event.key === 'Enter') onFinishEdit(draft);
    if (event.key === 'Escape') onFinishEdit(null);
  };
  return (
    <TextInput
      ref={input}
      size="xs"
      aria-label="Tab name"
      value={draft}
      maxLength={80}
      w={160}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onKeyDown={onKeyDown}
      onBlur={() => onFinishEdit(draft)}
      onClick={(event) => event.stopPropagation()}
    />
  );
}

interface TabMenuProps {
  readonly tab: ResultTabData;
  readonly opened: boolean;
  readonly onChange: (opened: boolean) => void;
  readonly onRename: () => void;
  readonly onPin: (pinned: boolean) => void;
  readonly onClose: (mode: CloseResultTabsMode) => void;
}

function TabMenu({ tab, opened, onChange, onRename, onPin, onClose }: TabMenuProps) {
  return (
    <Menu opened={opened} onChange={onChange} position="bottom-start" shadow="md" withinPortal>
      <Menu.Target>
        <ActionIcon component="span" size="xs" variant="subtle" aria-label="Tab actions" onClick={(event) => event.stopPropagation()}>
          <IconDots size={12} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item leftSection={tab.pinned ? <IconPinnedOff size={14} /> : <IconPin size={14} />} onClick={() => onPin(!tab.pinned)}>
          {tab.pinned ? 'Unpin' : 'Pin (keep on next run)'}
        </Menu.Item>
        <Menu.Item leftSection={<IconPencil size={14} />} onClick={onRename}>
          Rename
        </Menu.Item>
        <Menu.Divider />
        <Menu.Item leftSection={<IconX size={14} />} onClick={() => onClose('tab')}>
          Close
        </Menu.Item>
        <Menu.Item onClick={() => onClose('others')}>Close Others</Menu.Item>
        <Menu.Item onClick={() => onClose('all')}>Close All</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}

/** Result tabs (pin, rename, close via the ⋯ menu or right-click) and the Messages tab with its count. */
export function ResultTabBar({ tabs, active, messageCount, hasError, onActivate, onPin, onRename, onClose }: ResultTabBarProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  return (
    <Tabs value={active} onChange={(v) => v && onActivate(v)} variant="default">
      <Tabs.List px="xs" style={{ flexWrap: 'nowrap', overflowX: 'auto' }}>
        {tabs.map((tab) => (
          <Tabs.Tab
            key={tab.id}
            value={tab.id}
            size="xs"
            onContextMenu={(event) => {
              event.preventDefault();
              // Opened after this event, so the menu's click-outside handling does not close it at once.
              setTimeout(() => setMenuFor(tab.id), 0);
            }}
            leftSection={tab.pinned ? <IconPin size={12} aria-label="Pinned" /> : undefined}
            rightSection={
              <TabMenu
                tab={tab}
                opened={menuFor === tab.id}
                onChange={(opened) => setMenuFor(opened ? tab.id : null)}
                onRename={() => setEditing(tab.id)}
                onPin={(pinned) => onPin(tab.id, pinned)}
                onClose={(mode) => onClose(mode, tab.id)}
              />
            }
          >
            <TabTitle
              tab={tab}
              editing={editing === tab.id}
              onStartEdit={() => setEditing(tab.id)}
              onFinishEdit={(title) => {
                setEditing(null);
                if (title !== null && title.trim() !== '' && title !== tab.title) onRename(tab.id, title);
              }}
            />
          </Tabs.Tab>
        ))}
        <Tabs.Tab value={MESSAGES_TAB} size="xs" leftSection={<IconMessage size={12} />}>
          <Group gap={4} wrap="nowrap">
            Messages
            {messageCount > 0 && (
              <Badge size="xs" circle={messageCount < 10} color={hasError ? 'red' : 'blue'} variant={hasError ? 'filled' : 'light'}>
                {messageCount}
              </Badge>
            )}
          </Group>
        </Tabs.Tab>
      </Tabs.List>
    </Tabs>
  );
}
