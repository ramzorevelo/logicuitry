import { describe, expect, it } from 'vitest';
import { placeFlyout } from './flyoutPlacement';

const viewport = { width: 1000, height: 800 };
const popup = { left: 200, top: 30, right: 420, bottom: 300 };
const item = { left: 200, top: 100, right: 420, bottom: 124 };
const size = { width: 200, height: 150 };

describe('placeFlyout', () => {
  it('opens right of the popup, level with its item', () => {
    expect(placeFlyout(item, popup, size, viewport)).toEqual({ left: 420, top: 100 });
  });

  it('flips left when the right side has no room', () => {
    const right = { left: 700, top: 30, right: 920, bottom: 300 };
    expect(placeFlyout(item, right, size, viewport)).toEqual({ left: 500, top: 100 });
  });

  it('pins to the right edge when neither side fits', () => {
    const wide = { width: 900, height: 150 };
    expect(placeFlyout(item, popup, wide, viewport)).toEqual({ left: 100, top: 100 });
  });

  it('rises so its bottom stays on screen', () => {
    const low = { ...item, top: 750, bottom: 774 };
    expect(placeFlyout(low, popup, size, viewport).top).toBe(650);
  });

  it('never goes above the viewport when taller than it', () => {
    expect(placeFlyout(item, popup, { width: 200, height: 900 }, viewport).top).toBe(0);
  });
});
