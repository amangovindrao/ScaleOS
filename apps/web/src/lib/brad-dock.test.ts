import { describe, expect, it } from 'vitest';
import { clampBradPosition, defaultBradPosition, panelPlacement } from './brad-dock';

describe('Brad dock placement', () => {
  it('keeps the orb inside the screen', () => {
    expect(clampBradPosition(-40, 900, 1280, 800)).toEqual({ x: 12, y: 724 });
    expect(clampBradPosition(2000, -10, 1280, 800)).toEqual({ x: 1204, y: 12 });
  });

  it('starts in the lower right', () => {
    expect(defaultBradPosition(1280, 800)).toEqual({ x: 1200, y: 720 });
  });

  it('opens the panel above the orb when there is room', () => {
    expect(panelPlacement({ x: 1200, y: 720 }, 1280, 800, 384, 420)).toEqual({
      left: 880,
      top: 288,
    });
  });
});
