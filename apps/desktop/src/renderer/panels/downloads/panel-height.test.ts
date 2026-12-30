import { describe, expect, it } from 'vitest';

import { draggedPanelHeight, maxPanelHeight, panelHeight } from './panel-height';

describe('panelHeight', () => {
  it('gives the height the user gave, or the default', () => {
    expect(panelHeight(420, 900)).toBe(420);
    expect(panelHeight(null, 900)).toBe(320);
  });

  it('keeps the height between the least and what the window leaves', () => {
    expect(panelHeight(50, 900)).toBe(200);
    expect(panelHeight(850, 900)).toBe(740);
    expect(maxPanelHeight(900)).toBe(740);
  });

  it('gives the least height in a window too low for it', () => {
    expect(maxPanelHeight(300)).toBe(200);
    expect(panelHeight(null, 300)).toBe(200);
  });
});

describe('draggedPanelHeight', () => {
  it('grows as the edge is dragged up and shrinks as it is dragged down, within the limits', () => {
    expect(draggedPanelHeight(320, 500, 400, 900)).toBe(420);
    expect(draggedPanelHeight(320, 500, 560, 900)).toBe(260);
    expect(draggedPanelHeight(320, 500, 100, 900)).toBe(720);
    expect(draggedPanelHeight(320, 500, 800, 900)).toBe(200);
  });
});
