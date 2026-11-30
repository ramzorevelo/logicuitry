import { describe, expect, it } from 'vitest';
import { holeWorld, ROW_Y } from '../../core/breadboard/geometry';
import { makeFixtureDoc } from '../../render/breadboard/fixture';
import { selectionAt, sameStructure } from './breadboardEdit';

const doc = makeFixtureDoc();
const at = doc.boards[0]!.at;
const channel = (col: number) => ({ x: at.x + col, y: at.y + (ROW_Y.f + ROW_Y.e) / 2 });

describe('selectionAt', () => {
  it('never picks the board on an empty hole', () => {
    expect(selectionAt(doc, holeWorld(doc.boards, { board: 'B1', col: 10, row: 'a' }), null)).toBe(
      null,
    );
    const nearHole = holeWorld(doc.boards, { board: 'B1', col: 10, row: 'i' });
    expect(selectionAt(doc, { x: nearHole.x + 0.4, y: nearHole.y }, null)).toBe(null);
  });

  it('picks the board away from every hole: the channel, the margin', () => {
    expect(selectionAt(doc, channel(25), null)).toEqual({ kind: 'board', id: 'B1' });
    expect(selectionAt(doc, { x: at.x + 0.2, y: at.y + 9.5 }, null)).toEqual({
      kind: 'board',
      id: 'B1',
    });
  });

  it('picks a jumper routed under a chip on its path, the chip elsewhere on the body', () => {
    const under = makeFixtureDoc({
      jumpers: [
        {
          id: 'JU',
          a: { board: 'B1', col: 8, row: 'c' },
          b: { board: 'B1', col: 8, row: 'h' },
          bends: [],
          color: 'blue',
        },
      ],
    });
    expect(selectionAt(under, channel(8), null)).toEqual({ kind: 'jumper', id: 'JU' });
    expect(selectionAt(under, channel(6), null)).toEqual({ kind: 'part', id: 'U1' });
    expect(selectionAt(doc, channel(8), null)).toEqual({ kind: 'part', id: 'U1' });
  });

  it('keeps the selected jumper first', () => {
    const p = holeWorld(doc.boards, { board: 'B1', col: 12, row: 'c' });
    expect(selectionAt(doc, p, 'J2')).toEqual({ kind: 'jumper', id: 'J2' });
  });
});

describe('sameStructure', () => {
  it('compares plain values deeply and ignores key order', () => {
    expect(sameStructure({ a: [1, { b: 2 }], c: 'x' }, { c: 'x', a: [1, { b: 2 }] })).toBe(true);
    expect(sameStructure({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(sameStructure({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameStructure([], {})).toBe(false);
    expect(sameStructure(null, {})).toBe(false);
  });
});
