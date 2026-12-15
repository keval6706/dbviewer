import { useReactFlow, type Viewport } from '@xyflow/react';
import { useRef, type MouseEvent, type PointerEvent } from 'react';
import { beyondClick, pannedViewport, startsPan, type Point } from './panGesture';

export { TABLE_DRAG_HANDLE } from './panGesture';

interface Pan {
  readonly pointer: number;
  readonly from: Point;
  readonly start: Viewport;
  moved: boolean;
}

export interface BodyPanHandlers {
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
  readonly onClickCapture: (event: MouseEvent<HTMLElement>) => void;
}

/**
 * Dragging the body of a table pans the diagram, as dragging the empty canvas does.
 * React Flow never pans from a draggable node, so with large diagrams that fill the
 * screen there would be almost nowhere left to grab.
 */
export function useBodyPan(): BodyPanHandlers {
  const flow = useReactFlow();
  const pan = useRef<Pan | null>(null);
  const justPanned = useRef(false);

  const end = (event: PointerEvent<HTMLElement>) => {
    const current = pan.current;
    if (!current || current.pointer !== event.pointerId) return;
    justPanned.current = current.moved;
    pan.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  return {
    onPointerDown: (event) => {
      if (!startsPan(event.button, event.target as Element)) return;
      justPanned.current = false;
      pan.current = { pointer: event.pointerId, from: { x: event.clientX, y: event.clientY }, start: flow.getViewport(), moved: false };
    },
    onPointerMove: (event) => {
      const current = pan.current;
      if (!current || current.pointer !== event.pointerId) return;
      const to = { x: event.clientX, y: event.clientY };
      if (!current.moved) {
        if (!beyondClick(current.from, to)) return;
        current.moved = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      void flow.setViewport(pannedViewport(current.start, current.from, to));
    },
    onPointerUp: end,
    onPointerCancel: end,
    // A pan ends with a click on the table; don't let it select the table as well.
    onClickCapture: (event) => {
      if (!justPanned.current) return;
      justPanned.current = false;
      event.stopPropagation();
    },
  };
}
