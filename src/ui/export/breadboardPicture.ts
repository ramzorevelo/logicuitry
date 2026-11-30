import type { Breadboard } from '../../core/breadboard/types';
import { drawBreadboard, type BreadboardViewState } from '../../render/breadboard/draw';
import { breadboardBounds } from '../../render/breadboard/layout';
import type { Theme } from '../../render/theme';
import type { ExportPicture } from './exportPicture';

/** CSS pixels per 0.1 in pitch: a 30-column board lands near 800 px wide. */
export const BREADBOARD_EXPORT_ZOOM = 24;
const MARGIN_PITCH = 1;

/**
 * The boards, parts and jumpers framed by their bounds plus a margin, with no hover,
 * selection or ghost. Null for a document with no board. `view` carries live state
 * (lit LEDs, jumper signals) when the export should show a powered board.
 */
export function breadboardPicture(
  theme: Theme,
  doc: Breadboard,
  view: BreadboardViewState = {},
): ExportPicture | null {
  const bounds = breadboardBounds(doc);
  if (!bounds) return null;
  const width = Math.ceil((bounds.w + 2 * MARGIN_PITCH) * BREADBOARD_EXPORT_ZOOM);
  const height = Math.ceil((bounds.h + 2 * MARGIN_PITCH) * BREADBOARD_EXPORT_ZOOM);
  const viewport = {
    panX: bounds.x - MARGIN_PITCH,
    panY: bounds.y - MARGIN_PITCH,
    zoom: BREADBOARD_EXPORT_ZOOM,
  };
  return {
    width,
    height,
    draw: (ctx) => {
      // drawBreadboard sets its own transform from dpr, so the scale comes in as dpr.
      const dpr = ctx.getTransform().a;
      drawBreadboard(ctx, theme, {
        ...view,
        doc,
        viewport,
        dpr,
        size: { w: width, h: height },
        selection: null,
        hoverHoles: [],
        ghost: null,
      });
    },
  };
}
