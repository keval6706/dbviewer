import { describe, expect, it } from 'vitest';
import { beyondClick, pannedViewport, startsPan, type Closest } from '../../webview-ui/features/erd/panGesture';

/** A stand-in for a DOM element: `closest` matches the simple selectors bodyPan uses (a class or a tag, matched as written). */
function element(selector: string, parent: Closest | null = null): Closest {
  const matches = (s: string) => s === selector;
  const self: Closest = {
    closest: (list) => (list.split(',').map((s) => s.trim()).some(matches) ? self : (parent?.closest(list) ?? null)),
  };
  return self;
}

const tableEl = element('.erd-table');
const header = element('.erd-table-header', tableEl);
const title = element('.erd-table-name', header);
const openButton = element('button', header);
const column = element('.erd-column', tableEl);
const columnName = element('.erd-column-name', column);

describe('ER diagram: dragging a table body pans the diagram', () => {
  it('moves the viewport with the pointer and keeps the zoom', () => {
    expect(pannedViewport({ x: 10, y: 20, zoom: 0.5 }, { x: 100, y: 100 }, { x: 160, y: 70 })).toEqual({ x: 70, y: -10, zoom: 0.5 });
  });

  it('pans from a column, but not from the title bar, which moves the table', () => {
    expect(startsPan(0, columnName)).toBe(true);
    expect(startsPan(0, title)).toBe(false);
    expect(startsPan(0, header)).toBe(false);
  });

  it('treats a press that barely moves as a click', () => {
    expect(beyondClick({ x: 0, y: 0 }, { x: 2, y: 2 })).toBe(false);
    expect(beyondClick({ x: 0, y: 0 }, { x: 3, y: 0 })).toBe(true);
  });

  it('ignores buttons inside the table and other mouse buttons', () => {
    expect(startsPan(0, openButton)).toBe(false);
    expect(startsPan(2, columnName)).toBe(false);
    expect(startsPan(0, null)).toBe(false);
  });
});
