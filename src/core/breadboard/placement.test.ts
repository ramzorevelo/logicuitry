import { describe, expect, it } from 'vitest';
import { holeWorld } from './geometry';
import { edit, h, halfAdder, jumper } from './halfAdder.fixture';
import {
  boardMoveRefusal,
  jumperCrossing,
  jumperPoints,
  jumperRefusal,
  leadClash,
  occupancy,
  seatRefusal,
} from './placement';
import type { BbPart, Breadboard } from './types';

const doc = halfAdder();

const withBoards = (d: Breadboard, boards: Breadboard['boards']): Breadboard => ({ ...d, boards });

describe('occupancy', () => {
  it('maps every lead and jumper end to its owner', () => {
    const used = occupancy(doc);
    expect(used.get('B1/3e')).toMatchObject({ owner: 'U1', kind: 'part', pin: '1' });
    expect(used.get('B1/9e')).toMatchObject({ owner: 'U1', pin: '7' });
    expect(used.get('B1/3f')).toMatchObject({ owner: 'U1', pin: '14' });
    expect(used.get('B1/23h')).toMatchObject({ owner: 'SW1', pin: '2' });
    expect(used.get('B1/24c')).toMatchObject({ owner: 'D1', pin: 'K' });
    expect(used.get('B1/3d')).toMatchObject({ owner: 'jA', kind: 'jumper', pin: 'a' });
    expect(used.get('B1/25B-')).toMatchObject({ owner: 'R1', pin: '2' });
    expect(used.has('B1/1a')).toBe(false);
  });

  it('is memoised by document', () => {
    expect(occupancy(doc)).toBe(occupancy(doc));
  });

  it('finds a clash, ignoring the moving part itself', () => {
    expect(leadClash(doc, [h(1, 'a'), h(3, 'e')])?.owner).toBe('U1');
    expect(leadClash(doc, [h(3, 'e')], 'U1')).toBeNull();
  });
});

describe('seating a part', () => {
  const led = (legs: [ReturnType<typeof h>, ReturnType<typeof h>]): BbPart => ({
    id: 'D9',
    kind: 'led',
    color: 'red',
    legs,
  });

  it('accepts free holes and the part in its own seat', () => {
    expect(seatRefusal(doc, led([h(1, 'a'), h(2, 'a')]))).toBeNull();
    expect(seatRefusal(doc, doc.parts[0]!)).toBeNull();
  });

  it('refuses a taken hole', () => {
    const u3: BbPart = {
      id: 'U3',
      kind: 'dip',
      part: '74LS04',
      seat: { board: 'B1', col: 3, rows: ['f', 'e'], rot: 0 },
    };
    expect(seatRefusal(doc, u3)).toBe('3e already holds U1 pin 1');
    expect(seatRefusal(doc, led([h(1, 'a'), h(3, 'd')]))).toBe('3d already holds a jumper end');
  });

  it('refuses rows the package cannot span', () => {
    const u3: BbPart = {
      id: 'U3',
      kind: 'dip',
      part: '74LS04',
      seat: { board: 'B1', col: 3, rows: ['g', 'e'], rot: 0 },
    };
    expect(seatRefusal(doc, u3)).toBe('A DIP14 seats in two rows 0.3 in apart');
    const wide: BbPart = {
      id: 'U4',
      kind: 'dip',
      part: '74LS154',
      seat: { board: 'B1', col: 1, rows: ['f', 'e'], rot: 0 },
    };
    expect(seatRefusal(doc, wide)).toBe('A DIP24W seats in two rows 0.6 in apart');
  });

  it('refuses leads off the board, on two boards, or sharing a hole', () => {
    const off: BbPart = {
      id: 'U3',
      kind: 'dip',
      part: '74LS04',
      seat: { board: 'B1', col: 28, rows: ['f', 'e'], rot: 0 },
    };
    expect(seatRefusal(doc, off)).toBe('Not every lead lands in a hole');
    expect(seatRefusal(doc, led([h(1, 'a'), h(24, 'B+')]))).toBe('Not every lead lands in a hole');
    const two = withBoards(doc, [...doc.boards, { id: 'B2', size: 'half', at: { x: 32, y: 0 } }]);
    expect(seatRefusal(two, led([h(1, 'a'), h(1, 'a', 'B2')]))).toBe('A part seats on one board');
    expect(seatRefusal(doc, led([h(1, 'a'), h(1, 'a')]))).toBe('Two leads cannot share a hole');
  });

  it('refuses a hole a jumper runs over', () => {
    expect(seatRefusal(doc, led([h(7, 'd'), h(1, 'a')]))).toBe('A jumper runs over 7d');
  });
});

describe('drawing a jumper', () => {
  it('refuses one hole at both ends, a zero-length run and a hole off the board', () => {
    expect(jumperRefusal(doc, { a: h(1, 'a'), b: h(1, 'a'), bends: [] })).toBe(
      'A jumper cannot start and end in one hole',
    );
    const start = holeWorld(doc.boards, h(1, 'a'));
    expect(jumperRefusal(doc, { a: h(1, 'a'), b: h(2, 'a'), bends: [start] })).toBe(
      'Two bends sit on one point',
    );
    expect(jumperRefusal(doc, { a: h(1, 'a'), b: h(24, 'T+'), bends: [] })).toBe(
      'A jumper ends in a hole',
    );
  });

  it('refuses an end in a taken hole', () => {
    expect(jumperRefusal(doc, { a: h(3, 'e'), b: h(1, 'a'), bends: [] })).toBe(
      '3e already holds U1 pin 1',
    );
  });

  it('refuses a run over a lead, naming the first one crossed', () => {
    expect(jumperRefusal(doc, { a: h(2, 'e'), b: h(10, 'e'), bends: [] })).toBe(
      'The jumper would pass over U1 pin 1 at 3e',
    );
    const back = { a: h(10, 'e'), b: h(2, 'e'), bends: [] };
    expect(jumperCrossing(doc, jumperPoints(doc.boards, back), [back.a, back.b])?.pin).toBe('7');
  });

  it('accepts a route bent round the leads, and a jumper redrawn in place', () => {
    const route = {
      a: h(2, 'e'),
      b: h(10, 'e'),
      bends: [
        { x: 2, y: 9.5 },
        { x: 10, y: 9.5 },
      ],
    };
    expect(jumperRefusal(doc, route)).toBeNull();
    const jA = doc.jumpers.find((j) => j.id === 'jA')!;
    expect(jumperRefusal(doc, jA, 'jA')).toBeNull();
  });

  it('lets a jumper moved past its own old end hole through', () => {
    const base = edit(doc, { jumpers: (js) => [...js, jumper('jx', h(10, 'a'), h(10, 'b'))] });
    const moved = { a: h(10, 'a'), b: h(10, 'c'), bends: [] };
    expect(jumperRefusal(base, moved)).toBe('10a already holds a jumper end');
    expect(jumperRefusal(base, moved, 'jx')).toBeNull();
  });

  it('may cross empty holes and other jumpers', () => {
    expect(jumperRefusal(doc, { a: h(8, 'a'), b: h(8, 'B+'), bends: [] })).toBeNull();
    const crossing = edit(doc, { jumpers: (js) => [...js, jumper('jx', h(10, 'a'), h(10, 'b'))] });
    expect(jumperRefusal(crossing, { a: h(11, 'c'), b: h(11, 'b'), bends: [] })).toBeNull();
  });
});

describe('moving a board', () => {
  const two = withBoards(doc, [...doc.boards, { id: 'B2', size: 'half', at: { x: 40, y: 0 } }]);

  it('lets boards touch edge to edge but not overlap', () => {
    expect(boardMoveRefusal(two, 'B2', { x: 32, y: 0 })).toBeNull();
    expect(boardMoveRefusal(two, 'B2', { x: 0, y: 19 })).toBeNull();
    expect(boardMoveRefusal(two, 'B2', { x: 31, y: 0 })).toBe('Boards may not overlap');
    expect(boardMoveRefusal(two, 'B2', { x: 10, y: 10 })).toBe('Boards may not overlap');
  });
});
