import type { Viewport } from '@xyflow/react';

/** Tables move only by their title bar; this selector marks it (React Flow's `dragHandle`). */
export const TABLE_DRAG_HANDLE = '.erd-table-header';

/** The part of a DOM element this needs, so it can be tested without a browser. */
export interface Closest {
  closest(selectors: string): Closest | null;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The viewport after the pointer moved from `from` to `to`: the diagram follows the pointer at any zoom. */
export function pannedViewport(start: Viewport, from: Point, to: Point): Viewport {
  return { x: start.x + to.x - from.x, y: start.y + to.y - from.y, zoom: start.zoom };
}

/** True when the press starts a pan: the main button, and not on the title bar or a control inside the table. */
export function startsPan(button: number, target: Closest | null): boolean {
  return button === 0 && target !== null && target.closest(`${TABLE_DRAG_HANDLE}, button, a, input`) === null;
}

/** Pointer travel, in screen pixels, before a press on a table counts as a pan rather than a click. */
const CLICK_SLOP = 3;

export function beyondClick(from: Point, to: Point): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) >= CLICK_SLOP;
}
