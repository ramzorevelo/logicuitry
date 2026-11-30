import { describe, expect, it, vi } from 'vitest';
import { createFitHold } from './fitHold';

describe('createFitHold', () => {
  it('refits on every resize after a fit, while the layout settles', () => {
    const hold = createFitHold();
    const refit = vi.fn();
    hold.noteFit();
    hold.canvasResized(refit);
    hold.canvasResized(refit);
    expect(refit).toHaveBeenCalledTimes(2);
  });

  it('keeps the camera on a resize once the person has acted', () => {
    const hold = createFitHold();
    const refit = vi.fn();
    hold.noteFit();
    hold.release();
    hold.canvasResized(refit);
    expect(refit).not.toHaveBeenCalled();
  });

  it('never refits before the first fit', () => {
    const refit = vi.fn();
    createFitHold().canvasResized(refit);
    expect(refit).not.toHaveBeenCalled();
  });

  it('leaves a dock change to the refit while held, and keeps the centre once released', () => {
    const hold = createFitHold();
    const keepCentre = vi.fn();
    hold.noteFit();
    hold.dockResized(120, keepCentre);
    expect(keepCentre).not.toHaveBeenCalled();
    hold.release();
    hold.dockResized(120, keepCentre);
    hold.dockResized(0, keepCentre);
    expect(keepCentre).toHaveBeenCalledOnce();
    expect(keepCentre).toHaveBeenCalledWith(120);
  });
});
