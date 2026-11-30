import { describe, expect, it, vi } from 'vitest';
import { makeTestTheme } from '../theme.fixture';
import type { Theme } from '../theme';
import { drawBreadboard } from './draw';
import { makeFixtureDoc } from './fixture';

/** Accepts every 2D call and property so a draw cannot fail on a missing stub. */
function mockCtx(): CanvasRenderingContext2D {
  const store: Record<string, unknown> = {};
  return new Proxy(store, {
    get: (t, k: string) => {
      if (k in t) return t[k];
      if (k === 'createPattern') return () => null;
      return vi.fn();
    },
    set: (t, k: string, v) => {
      t[k] = v;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

const dark = (): Theme =>
  makeTestTheme({
    name: 'dark',
    appearance: 'dark',
    colors: { ...makeTestTheme().colors, ink: '#eee' },
  });

const view = { panX: 0, panY: 0, zoom: 20 };

describe('drawBreadboard', () => {
  it.each([
    ['light', makeTestTheme()],
    ['dark', dark()],
  ])('draws a populated board without throwing in %s', (_name, theme) => {
    expect(() =>
      drawBreadboard(mockCtx(), theme, {
        doc: makeFixtureDoc(),
        viewport: view,
        dpr: 2,
        size: { w: 800, h: 600 },
        selection: 'J1',
        hoverHoles: [{ board: 'B1', col: 3, row: 'a' }],
        jumperSignal: new Map([
          ['J1', '1'],
          ['J2', 'Z'],
        ]),
        litLeds: new Set(['D1']),
        switchThrow: new Map([['S1', 3]]),
        pressedButtons: new Set(['SW1']),
        ratsnest: [
          [
            { board: 'B1', col: 1, row: 'a' },
            { board: 'B1', col: 9, row: 'a' },
          ],
        ],
        ratsnestEnds: [{ board: 'B1', col: 1, row: 'a' }],
        ghost: {
          kind: 'jumper',
          points: [
            { x: 11, y: 6 },
            { x: 14, y: 9 },
          ],
          color: 'blue',
          invalid: true,
        },
      }),
    ).not.toThrow();
  });

  it('draws every ghost kind, and a flat-lod frame', () => {
    const doc = makeFixtureDoc();
    const flat = { ...makeTestTheme(), lod: 'flat' as const };
    for (const ghost of [
      { kind: 'part' as const, part: doc.parts[0]!, invalid: true },
      { kind: 'part' as const, part: doc.parts[4]! },
      { kind: 'part' as const, part: doc.parts[5]!, invalid: true },
      null,
    ])
      expect(() =>
        drawBreadboard(mockCtx(), flat, { doc, viewport: view, dpr: 1, ghost, xray: false }),
      ).not.toThrow();
  });

  it('survives a jumper whose board is missing and an empty document', () => {
    const doc = makeFixtureDoc();
    const broken = {
      ...doc,
      jumpers: [{ ...doc.jumpers[0]!, a: { board: 'gone', col: 1, row: 'a' as const } }],
    };
    expect(() =>
      drawBreadboard(mockCtx(), makeTestTheme(), { doc: broken, viewport: view, dpr: 1 }),
    ).not.toThrow();
    expect(() =>
      drawBreadboard(mockCtx(), makeTestTheme(), {
        doc: { ...doc, boards: [], parts: [], jumpers: [] },
        viewport: view,
        dpr: 1,
      }),
    ).not.toThrow();
  });
});
