import { IconArrowAutofitWidth, IconArrowLeft, IconArrowRight, IconEye, IconEyeOff, IconPin, IconPinnedOff, IconRestore } from '@tabler/icons-react';
import type { GridMenuItem } from './GridContextMenu';
import type { GridColumns } from './useGridColumns';

const isMac = (): boolean => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Shortcut hint for Alt+Shift+Left/Right. */
export function moveShortcut(direction: 'left' | 'right'): string {
  const arrow = direction === 'left' ? '←' : '→';
  return isMac() ? `⌥⇧${arrow}` : `Alt+Shift+${direction === 'left' ? 'Left' : 'Right'}`;
}

/** Column entries of the grid's context menu, for the columns `targets` (view indexes). */
export function columnMenuItems(cols: GridColumns, targets: readonly number[]): GridMenuItem[] {
  if (targets.length === 0) return [];
  const single = targets.length === 1 ? targets[0] : null;
  const key = single === null ? undefined : cols.keys[cols.visible[single] ?? -1];
  const allPinned = targets.every((v) => v < cols.pinnedCount);
  const what = single === null ? `${targets.length} columns` : 'column';
  const hidesAll = targets.length >= cols.visible.length;
  const items: GridMenuItem[] = [
    { key: 'col-hide', label: `Hide ${what}`, icon: <IconEyeOff size={14} />, disabled: hidesAll, onClick: () => cols.hide(targets), dividerBefore: true },
    allPinned
      ? { key: 'col-unpin', label: `Unpin ${what}`, icon: <IconPinnedOff size={14} />, onClick: () => cols.unpin(targets) }
      : { key: 'col-pin', label: `Pin ${what}`, icon: <IconPin size={14} />, onClick: () => cols.pin(targets) },
  ];
  if (single !== null && key !== undefined) {
    items.push(
      {
        key: 'col-left',
        label: 'Move left',
        icon: <IconArrowLeft size={14} />,
        shortcut: moveShortcut('left'),
        disabled: !cols.canMoveBy(single, -1),
        onClick: () => cols.moveBy(single, -1),
      },
      {
        key: 'col-right',
        label: 'Move right',
        icon: <IconArrowRight size={14} />,
        shortcut: moveShortcut('right'),
        disabled: !cols.canMoveBy(single, 1),
        onClick: () => cols.moveBy(single, 1),
      },
      { key: 'col-autofit', label: 'Autofit width', icon: <IconArrowAutofitWidth size={14} />, onClick: () => cols.autofit(single) },
    );
  }
  if (cols.hiddenCount > 0) {
    items.push({ key: 'col-show-all', label: `Show all columns (${cols.hiddenCount} hidden)`, icon: <IconEye size={14} />, onClick: cols.showAll });
  }
  if (cols.isCustomized) {
    items.push({ key: 'col-reset', label: 'Reset view', icon: <IconRestore size={14} />, onClick: cols.reset });
  }
  return items;
}
