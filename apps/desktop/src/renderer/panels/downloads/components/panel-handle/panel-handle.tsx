import { useRef } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';

import {
  draggedPanelHeight,
  maxPanelHeight,
  MIN_PANEL_HEIGHT,
  PANEL_HEIGHT_STEP,
  panelHeight,
} from '../../panel-height';

import classes from './panel-handle.module.css';

interface PanelHandleProps {
  /** The height of the open panel, in pixels. */
  height: number;
  /** The inner height of the window, in pixels. */
  windowHeight: number;
  /** Called with the panel's height while the user drags its edge. */
  onDrag: (height: number) => void;
  /** Called with the height the user leaves the panel at: once they let go of its edge, or at a press of an arrow key. */
  onResize: (height: number) => void;
}

/**
 * The top edge of the open downloads panel, which the user drags up or down to make the panel higher or lower, or moves
 * with the arrow keys once it has the focus.
 */
export function PanelHandle({ height, windowHeight, onDrag, onResize }: PanelHandleProps) {
  const { t } = useTranslation();
  const dragRef = useRef<{ fromY: number; height: number } | null>(null);

  /** The height the edge dragged to where `event` happened gives the panel, while the user drags it. */
  function draggedTo(event: PointerEvent<HTMLDivElement>): number | null {
    const drag = dragRef.current;

    return drag && draggedPanelHeight(drag.height, drag.fromY, event.clientY, windowHeight);
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const step = { ArrowUp: PANEL_HEIGHT_STEP, ArrowDown: -PANEL_HEIGHT_STEP }[event.key];

    if (step !== undefined) {
      event.preventDefault();
      onResize(panelHeight(height + step, windowHeight));
    }
  }

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={t('downloads.panel.resize')}
      aria-valuemin={MIN_PANEL_HEIGHT}
      aria-valuemax={maxPanelHeight(windowHeight)}
      aria-valuenow={height}
      tabIndex={0}
      className={classes.handle}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = { fromY: event.clientY, height };
      }}
      onPointerMove={(event) => {
        const dragged = draggedTo(event);

        if (dragged !== null) {
          onDrag(dragged);
        }
      }}
      onPointerUp={(event) => {
        const dragged = draggedTo(event);

        dragRef.current = null;

        if (dragged !== null) {
          onResize(dragged);
        }
      }}
      onPointerCancel={() => {
        dragRef.current = null;
        onResize(height);
      }}
      onKeyDown={keyDown}
    />
  );
}
