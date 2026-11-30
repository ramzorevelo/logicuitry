import { describe, expect, it, vi } from 'vitest';
import { makeFixtureDoc } from '../../render/breadboard/fixture';
import { boardRect } from '../../render/breadboard/layout';
import { makeTestTheme } from '../../render/theme.fixture';
import { BREADBOARD_EXPORT_ZOOM, breadboardPicture } from './breadboardPicture';

describe('breadboardPicture', () => {
  it('is null for a document with no board', () => {
    const doc = makeFixtureDoc({ boards: [], parts: [], jumpers: [] });
    expect(breadboardPicture(makeTestTheme(), doc)).toBeNull();
  });

  it('is sized from the bounds plus a margin', () => {
    const doc = makeFixtureDoc();
    const pic = breadboardPicture(makeTestTheme(), doc)!;
    const board = boardRect(doc.boards[0]!);
    expect(pic.height).toBe(Math.ceil((board.h + 2) * BREADBOARD_EXPORT_ZOOM));
    expect(pic.width).toBeGreaterThan(board.w * BREADBOARD_EXPORT_ZOOM);
  });

  it('draws onto a context without throwing', () => {
    const pic = breadboardPicture(makeTestTheme(), makeFixtureDoc())!;
    const ctx = new Proxy(
      {},
      {
        get: (_t, k: string) => (k === 'getTransform' ? () => ({ a: 2 }) : vi.fn()),
        set: () => true,
      },
    ) as unknown as CanvasRenderingContext2D;
    expect(() => pic.draw(ctx)).not.toThrow();
  });
});
