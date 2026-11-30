// Test-only: a small board carrying one of each part and a bent jumper.

import type { Breadboard } from '../../core/breadboard/types';

export function makeFixtureDoc(overrides: Partial<Breadboard> = {}): Breadboard {
  return {
    format: 'lcir.breadboard',
    formatVersion: 1,
    id: 'bb1',
    name: 'fixture',
    source: { file: 'fixture.lcirb', boardId: 'main' },
    snapshot: { parts: [], nets: [], packing: [], skipped: [] },
    timing: { mode: 'ideal', datasheet: 'typ', vendor: 'ti' },
    boards: [{ id: 'B1', size: 'half', at: { x: 10, y: 5 } }],
    parts: [
      {
        id: 'U1',
        kind: 'dip',
        part: '74LS08',
        seat: { board: 'B1', col: 5, rows: ['f', 'e'], rot: 0 },
      },
      {
        id: 'U2',
        kind: 'dip',
        part: '74LS86',
        seat: { board: 'B1', col: 15, rows: ['f', 'e'], rot: 180 },
      },
      { id: 'U3', kind: 'dip', part: '74LS04' },
      { id: 'S1', kind: 'switch', seat: { board: 'B1', col: 1, row: 'h', rot: 0 } },
      {
        id: 'D1',
        kind: 'led',
        color: 'red',
        legs: [
          { board: 'B1', col: 25, row: 'b' },
          { board: 'B1', col: 26, row: 'B-' },
        ],
      },
      {
        id: 'R1',
        kind: 'resistor',
        ohms: 330,
        legs: [
          { board: 'B1', col: 22, row: 'd' },
          { board: 'B1', col: 25, row: 'd' },
        ],
      },
      {
        id: 'SW1',
        kind: 'button',
        legs: [
          { board: 'B1', col: 28, row: 'j' },
          { board: 'B1', col: 28, row: 'g' },
        ],
      },
    ],
    jumpers: [
      {
        id: 'J1',
        a: { board: 'B1', col: 1, row: 'j' },
        b: { board: 'B1', col: 3, row: 'T+' },
        bends: [{ x: 12, y: 8.5 }],
        color: 'red',
      },
      {
        id: 'J2',
        a: { board: 'B1', col: 7, row: 'c' },
        b: { board: 'B1', col: 20, row: 'c' },
        bends: [],
        color: 'black',
      },
    ],
    view: { x: 0, y: 0, zoom: 1 },
    ...overrides,
  };
}
