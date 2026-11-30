export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Viewport position for a submenu beside its parent item: right of the parent popup, else left
 *  of it, else hard against the viewport edge; top aligned with the item, raised to fit. */
export function placeFlyout(
  item: Box,
  popup: Box,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const fitsRight = popup.right + size.width <= viewport.width;
  const fitsLeft = popup.left - size.width >= 0;
  const left = fitsRight
    ? popup.right
    : fitsLeft
      ? popup.left - size.width
      : Math.max(0, viewport.width - size.width);
  const top = Math.max(0, Math.min(item.top, viewport.height - size.height));
  return { left, top };
}
