import { describe, expect, it } from 'vitest';
import { holeWorld } from '../../core/breadboard/geometry';
import type { DipPart } from '../../core/breadboard/types';
import { makeFixtureDoc } from './fixture';
import {
  bendAt,
  bendInsertIndex,
  boardRect,
  breadboardBounds,
  dipBody,
  hasLeftNeighbour,
  jumperAt,
  jumperUnderChipAt,
  occupiedHoles,
  partAt,
  standingBody,
  supplyRect,
} from './layout';

const doc = makeFixtureDoc();
const u1 = doc.parts[0] as DipPart;

describe('dipBody', () => {
  it('spans the pin columns and sits between the rows', () => {
    const body = dipBody(doc, u1)!;
    const pin1 = holeWorld(doc.boards, { board: 'B1', col: 5, row: 'e' });
    const pin14 = holeWorld(doc.boards, { board: 'B1', col: 5, row: 'f' });
    expect(body.x).toBeCloseTo(pin1.x - 0.45);
    expect(body.w).toBeCloseTo(6 + 0.9);
    expect(body.y).toBeCloseTo(pin14.y + 0.45);
    expect(body.y + body.h).toBeCloseTo(pin1.y - 0.45);
  });

  it('is null for a chip in the tray', () => {
    expect(standingBody(doc, doc.parts[2]!)).toBeNull();
  });
});

describe('partAt', () => {
  it('finds a chip by its body and a resistor by its lead run', () => {
    const body = dipBody(doc, u1)!;
    expect(partAt(doc, { x: body.x + 1, y: body.y + 1 })?.id).toBe('U1');
    const r = holeWorld(doc.boards, { board: 'B1', col: 23, row: 'd' });
    expect(partAt(doc, r)?.id).toBe('R1');
  });

  it('hits the part drawn on top: a resistor draws under a chip whatever the list order', () => {
    const body = dipBody(doc, u1)!;
    const at = { x: body.x + 1, y: body.y + 1 };
    const over = {
      ...doc,
      parts: [...doc.parts.filter((p) => p.id === 'U1'), ...doc.parts.filter((p) => p.id !== 'U1')],
    };
    expect(partAt(over, at)?.id).toBe('U1');
  });

  it('finds an LED by its lens and nothing on empty board', () => {
    const a = holeWorld(doc.boards, { board: 'B1', col: 25, row: 'b' });
    const k = holeWorld(doc.boards, { board: 'B1', col: 26, row: 'B-' });
    expect(partAt(doc, { x: (a.x + k.x) / 2, y: (a.y + k.y) / 2 })?.id).toBe('D1');
    expect(partAt(doc, { x: 40, y: 40 })).toBeNull();
  });

  it('finds a switch by its body', () => {
    const p = holeWorld(doc.boards, { board: 'B1', col: 2, row: 'h' });
    expect(partAt(doc, p)?.id).toBe('S1');
  });
});

describe('jumperAt', () => {
  it('hits a jumper on its curve and not far from it', () => {
    const a = holeWorld(doc.boards, { board: 'B1', col: 7, row: 'c' });
    expect(jumperAt(doc, { x: a.x + 3, y: a.y })?.id).toBe('J2');
    expect(jumperAt(doc, { x: a.x + 3, y: a.y + 2 })).toBeNull();
  });

  it('prefers the selected jumper where two overlap', () => {
    const both = makeFixtureDoc({
      jumpers: [
        {
          id: 'A',
          a: { board: 'B1', col: 7, row: 'c' },
          b: { board: 'B1', col: 20, row: 'c' },
          bends: [],
          color: 'red',
        },
        {
          id: 'B',
          a: { board: 'B1', col: 8, row: 'c' },
          b: { board: 'B1', col: 19, row: 'c' },
          bends: [],
          color: 'blue',
        },
      ],
    });
    const p = holeWorld(both.boards, { board: 'B1', col: 12, row: 'c' });
    expect(jumperAt(both, p)?.id).toBe('B');
    expect(jumperAt(both, p, 'A')?.id).toBe('A');
  });
});

describe('bendAt', () => {
  it('returns the nearest bend index within tolerance', () => {
    const j = doc.jumpers[0]!;
    expect(bendAt(j, { x: 12.1, y: 8.5 })).toBe(0);
    expect(bendAt(j, { x: 15, y: 8.5 })).toBeNull();
  });
});

describe('bendInsertIndex', () => {
  it('picks the run nearest the cursor', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    expect(bendInsertIndex(pts, { x: 5, y: 1 })).toBe(0);
    expect(bendInsertIndex(pts, { x: 9, y: 6 })).toBe(1);
  });
});

describe('breadboardBounds', () => {
  it('covers the board and its supply block', () => {
    const b = breadboardBounds(doc)!;
    const board = boardRect(doc.boards[0]!);
    const supply = supplyRect(doc.boards[0]!);
    expect(b.x).toBeCloseTo(supply.x);
    expect(b.x + b.w).toBeCloseTo(board.x + board.w);
  });

  it('is null with no board', () => {
    expect(breadboardBounds(makeFixtureDoc({ boards: [], parts: [], jumpers: [] }))).toBeNull();
  });

  it('drops the supply of a board butted against another', () => {
    const two = makeFixtureDoc({
      boards: [
        { id: 'B1', size: 'half', at: { x: 0, y: 0 } },
        { id: 'B2', size: 'half', at: { x: 32, y: 0 } },
      ],
      parts: [],
      jumpers: [],
    });
    expect(hasLeftNeighbour(two.boards, two.boards[1]!)).toBe(true);
    expect(hasLeftNeighbour(two.boards, two.boards[0]!)).toBe(false);
    const b = breadboardBounds(two)!;
    expect(b.x + b.w).toBe(64);
  });
});

describe('occupiedHoles', () => {
  it('lists pins, legs and jumper ends', () => {
    const occ = occupiedHoles(doc);
    expect(occ.has('B1/5e')).toBe(true);
    expect(occ.has('B1/25b')).toBe(true);
    expect(occ.has('B1/3T+')).toBe(true);
    expect(occ.has('B1/6a')).toBe(false);
  });
});

describe('jumperUnderChipAt', () => {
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
  const body = dipBody(under, u1)!;
  const midY = body.y + body.h / 2;

  it('finds a jumper through the chip body on its path only', () => {
    expect(jumperUnderChipAt(under, { x: 18, y: midY })?.id).toBe('JU');
    expect(jumperUnderChipAt(under, { x: body.x + 0.5, y: midY })).toBeNull();
  });

  it('ignores the same jumper outside any chip body', () => {
    const outside = holeWorld(under.boards, { board: 'B1', col: 8, row: 'd' });
    expect(jumperAt(under, outside)?.id).toBe('JU');
    expect(jumperUnderChipAt(under, outside)).toBeNull();
  });
});
