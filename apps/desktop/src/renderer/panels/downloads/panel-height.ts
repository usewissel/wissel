/** The height the open panel has until the user gives it one, in pixels. */
export const DEFAULT_PANEL_HEIGHT = 320;

/** The least height of the open panel, in pixels. */
export const MIN_PANEL_HEIGHT = 200;

/** How much of the window's height the open panel leaves above it, in pixels, so that the link field stays in sight. */
export const SPACE_ABOVE_PANEL = 160;

/** How far the keyboard moves the panel's edge at a press, in pixels. */
export const PANEL_HEIGHT_STEP = 16;

/** The most height of the open panel in a window `windowHeight` high, in pixels, and never below the least. */
export function maxPanelHeight(windowHeight: number): number {
  return Math.max(MIN_PANEL_HEIGHT, windowHeight - SPACE_ABOVE_PANEL);
}

/**
 * The height of the open panel in a window `windowHeight` high: `height`, or the default while the user has given none,
 * within the least and the most.
 */
export function panelHeight(height: number | null, windowHeight: number): number {
  return Math.min(Math.max(Math.round(height ?? DEFAULT_PANEL_HEIGHT), MIN_PANEL_HEIGHT), maxPanelHeight(windowHeight));
}

/**
 * The height of the open panel, `height` high when the user took its edge at `fromY`, now that they have dragged the
 * edge to `toY`, in a window `windowHeight` high: dragging up makes it higher.
 */
export function draggedPanelHeight(height: number, fromY: number, toY: number, windowHeight: number): number {
  return panelHeight(height + fromY - toY, windowHeight);
}
