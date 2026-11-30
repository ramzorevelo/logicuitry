/**
 * A fit frames the board area of the moment it runs, but a rotation or a panel opening settles its
 * layout a render or two later. Held, the fit follows each resize until the person acts; after
 * that a resize keeps their camera.
 */
export interface FitHold {
  readonly held: boolean;
  noteFit(): void;
  /** Touch, click, wheel or key: the camera is theirs now. */
  release(): void;
  /** The board area changed size; refits while held. */
  canvasResized(refit: () => void): void;
  /** The phone dock changed height; keeps the centre only once released. */
  dockResized(lostPx: number, keepCentre: (lostPx: number) => void): void;
}

export function createFitHold(): FitHold {
  let held = false;
  return {
    get held() {
      return held;
    },
    noteFit() {
      held = true;
    },
    release() {
      held = false;
    },
    canvasResized(refit) {
      if (held) refit();
    },
    dockResized(lostPx, keepCentre) {
      // The refit that follows the same resize frames the new height itself.
      if (!held && lostPx !== 0) keepCentre(lostPx);
    },
  };
}
