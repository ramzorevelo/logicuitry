// A hand-built half adder on one half board, wired cleanly: the tests break it on purpose.

import type { BbPart, Breadboard, Hole, HoleRow, Jumper, SnapshotNet } from './types';

export const h = (col: number, row: HoleRow, board = 'B1'): Hole => ({ board, col, row });

export const jumper = (id: string, a: Hole, b: Hole, bends: Jumper['bends'] = []): Jumper => ({
  id,
  a,
  b,
  bends,
  color: 'blue',
});

const ep = (part: string, pin: string) => ({ part, pin });

export const HALF_ADDER_NETS: SnapshotNet[] = [
  {
    name: 'VCC',
    rail: 'VCC',
    endpoints: [ep('U1', '14'), ep('U2', '14'), ep('SW1', '3'), ep('SW2', '3')],
  },
  {
    name: 'GND',
    rail: 'GND',
    endpoints: [
      ep('U1', '7'),
      ep('U2', '7'),
      ep('SW1', '1'),
      ep('SW2', '1'),
      ep('D1', 'K'),
      ep('D2', 'K'),
    ],
  },
  { name: 'A', endpoints: [ep('SW1', '2'), ep('U1', '1'), ep('U2', '1')] },
  { name: 'B', endpoints: [ep('SW2', '2'), ep('U1', '2'), ep('U2', '2')] },
  { name: 'SUM', endpoints: [ep('U1', '3'), ep('D1', 'A')] },
  { name: 'CARRY', endpoints: [ep('U2', '3'), ep('D2', 'A')] },
];

/** U1 '86 and U2 '08 across the channel, switches in the top half, LEDs with cathode resistors. */
export function halfAdder(): Breadboard {
  const parts: BbPart[] = [
    {
      id: 'U1',
      kind: 'dip',
      part: '74LS86',
      seat: { board: 'B1', col: 3, rows: ['f', 'e'], rot: 0 },
    },
    {
      id: 'U2',
      kind: 'dip',
      part: '74LS08',
      seat: { board: 'B1', col: 13, rows: ['f', 'e'], rot: 0 },
    },
    { id: 'SW1', kind: 'switch', seat: { board: 'B1', col: 22, row: 'h', rot: 0 } },
    { id: 'SW2', kind: 'switch', seat: { board: 'B1', col: 26, row: 'h', rot: 0 } },
    { id: 'D1', kind: 'led', color: 'red', legs: [h(23, 'c'), h(24, 'c')] },
    { id: 'D2', kind: 'led', color: 'green', legs: [h(25, 'c'), h(26, 'c')] },
    { id: 'R1', kind: 'resistor', ohms: 330, legs: [h(24, 'a'), h(25, 'B-')] },
    { id: 'R2', kind: 'resistor', ohms: 330, legs: [h(26, 'a'), h(26, 'B-')] },
  ];
  const jumpers: Jumper[] = [
    jumper('j1', h(3, 'j'), h(3, 'T+')),
    jumper('j2', h(9, 'a'), h(9, 'B-')),
    jumper('j3', h(13, 'j'), h(13, 'T+')),
    jumper('j4', h(19, 'a'), h(19, 'B-')),
    jumper('jA', h(3, 'd'), h(13, 'd')),
    jumper('jB', h(4, 'c'), h(14, 'c')),
    jumper('jSum', h(5, 'b'), h(23, 'b')),
    jumper('jCarry', h(15, 'd'), h(25, 'd')),
    jumper('jS1g', h(22, 'j'), h(22, 'T-')),
    jumper('jS1v', h(24, 'j'), h(23, 'T+')),
    jumper('jS1c', h(23, 'g'), h(13, 'a')),
    jumper('jS2g', h(26, 'j'), h(26, 'T-')),
    jumper('jS2v', h(28, 'j'), h(28, 'T+')),
    jumper('jS2c', h(27, 'g'), h(14, 'a')),
  ];
  return {
    format: 'lcir.breadboard',
    formatVersion: 1,
    id: 'bb-half-adder',
    name: 'Half adder',
    source: { file: 'half-adder.lcirb', boardId: 'half-adder' },
    snapshot: {
      parts: [
        { id: 'U1', kind: 'dip', part: '74LS86', from: ['main/g1'] },
        { id: 'U2', kind: 'dip', part: '74LS08', from: ['main/g2'] },
        { id: 'SW1', kind: 'switch', from: ['main/A'] },
        { id: 'SW2', kind: 'switch', from: ['main/B'] },
        { id: 'D1', kind: 'led', color: 'red', from: ['main/SUM'] },
        { id: 'D2', kind: 'led', color: 'green', from: ['main/CARRY'] },
      ],
      nets: HALF_ADDER_NETS,
      packing: [],
      skipped: [],
    },
    timing: { mode: 'ideal', datasheet: 'typ', vendor: 'ti' },
    boards: [{ id: 'B1', size: 'half', at: { x: 0, y: 0 } }],
    parts,
    jumpers,
    view: { x: 0, y: 0, zoom: 1 },
  };
}

/** A copy with `parts` and `jumpers` edited; the fixture itself is never shared. */
export function edit(
  doc: Breadboard,
  change: { parts?: (p: BbPart[]) => BbPart[]; jumpers?: (j: Jumper[]) => Jumper[] },
): Breadboard {
  return {
    ...doc,
    parts: change.parts ? change.parts(doc.parts) : doc.parts,
    jumpers: change.jumpers ? change.jumpers(doc.jumpers) : doc.jumpers,
  };
}
