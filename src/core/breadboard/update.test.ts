import { describe, expect, it } from 'vitest';
import { board, chipComp, comp, wire } from '../model/testFixtures';
import type { Board } from '../model/types';
import { builtinChipLibrary } from '../parts/packages';
import type { BbPart, Breadboard, Jumper } from './types';
import { newBreadboard, updateFromSchematic } from './update';

const lib = builtinChipLibrary();

function schematic(gates: string[], over: Partial<Board> = {}): Board {
  return board({
    id: 'sch-1',
    name: 'Adder',
    components: [
      comp('t', 'toggle'),
      comp('l', 'led', { color: 'green' }),
      ...gates.map((id) => comp(id, 'and')),
    ],
    wires: gates.length > 0 ? [wire('w1', ['t', 'y'], [gates[0]!, 'a'])] : [],
    ...over,
  });
}

const jumper: Jumper = {
  id: 'j1',
  a: { board: 'B1', col: 3, row: 'a' },
  b: { board: 'B1', col: 9, row: 'T+' },
  bends: [],
  color: 'red',
};

function seat(doc: Breadboard, id: string): Breadboard {
  return {
    ...doc,
    parts: doc.parts.map(
      (p): BbPart =>
        p.id === id && p.kind === 'dip'
          ? { ...p, seat: { board: 'B1', col: 5, rows: ['f', 'e'], rot: 0 } }
          : p,
    ),
    jumpers: [jumper],
  };
}

describe('newBreadboard', () => {
  it('starts with every part in the tray on one half board', () => {
    const doc = newBreadboard(schematic(['g1']), lib, 'adder.lcirb');
    expect(doc).toMatchObject({
      format: 'lcir.breadboard',
      formatVersion: 1,
      name: 'Adder',
      source: { file: 'adder.lcirb', boardId: 'sch-1' },
      boards: [{ id: 'B1', size: 'half', at: { x: 0, y: 0 } }],
      jumpers: [],
      view: { x: 0, y: 0, zoom: 1 },
      timing: { mode: 'ideal', datasheet: 'typ', vendor: 'ti' },
    });
    expect(doc.parts).toEqual([
      { id: 'U1', kind: 'dip', part: '74LS08' },
      { id: 'S1', kind: 'switch' },
      { id: 'D1', kind: 'led', color: 'green' },
    ]);
    expect(newBreadboard(schematic(['g1']), lib, 'adder.lcirb')).toEqual(doc);
  });
});

describe('updateFromSchematic', () => {
  it('refuses a schematic that is not the source', () => {
    const doc = newBreadboard(schematic(['g1']), lib, 'adder.lcirb');
    expect(updateFromSchematic(doc, schematic(['g1'], { id: 'other' }), lib)).toEqual({
      ok: false,
      reason: 'board-mismatch',
    });
  });

  it('adds to the tray and never moves seated parts or jumpers', () => {
    const doc = seat(newBreadboard(schematic(['g1']), lib, 'a.lcirb'), 'U1');
    const timing = { mode: 'datasheet', datasheet: 'max', vendor: 'ti' } as const;
    const res = updateFromSchematic(
      doc,
      schematic(['g1', 'g2', 'g3', 'g4', 'g5'], { timing }),
      lib,
    );
    if (!res.ok) throw new Error('refused');
    expect(res.doc.parts[0]).toEqual(doc.parts[0]);
    expect(res.doc.jumpers).toEqual([jumper]);
    expect(res.doc.timing).toEqual(timing);
    expect(res.report.added).toEqual([
      { id: 'U2', kind: 'dip', part: '74LS08', from: ['main/g5'] },
    ]);
    expect(res.doc.parts.at(-1)).toEqual({ id: 'U2', kind: 'dip', part: '74LS08' });
    expect(res.report.removed).toEqual([]);
    expect(res.report.packed.map((g) => `${g.path}:${g.dip}:${g.section}`)).toEqual([
      'main/g1:U1:1',
      'main/g2:U1:2',
      'main/g3:U1:3',
      'main/g4:U1:4',
      'main/g5:U2:1',
    ]);
    expect(res.report.defaulted).toEqual([{ key: 'and:2', part: '74LS08' }]);
  });

  it('removes a part the schematic dropped and keeps the jumpers', () => {
    const doc = seat(newBreadboard(schematic(['g1']), lib, 'a.lcirb'), 'U1');
    const res = updateFromSchematic(doc, schematic([]), lib);
    if (!res.ok) throw new Error('refused');
    expect(res.doc.parts.map((p) => p.id)).toEqual(['S1', 'D1']);
    expect(res.doc.jumpers).toEqual([jumper]);
    expect(res.report.removed.map((p) => p.id)).toEqual(['U1']);
    expect(res.report.netsChanged.map((n) => n.name)).toEqual(['GND', 'S1.2', 'VCC']);
    expect(res.report.netsChanged.find((n) => n.name === 'S1.2')).toEqual({
      name: 'S1.2',
      added: [],
      removed: [
        { part: 'S1', pin: '2' },
        { part: 'U1', pin: '1' },
      ],
    });
  });

  it('turns a package change into a remove plus an add', () => {
    const one = (part: string) => board({ id: 'sch-1', components: [chipComp('u', part, 'IC')] });
    const doc = seat(newBreadboard(one('74LS08'), lib, 'a.lcirb'), 'U1');
    const res = updateFromSchematic(doc, one('74LS32'), lib);
    if (!res.ok) throw new Error('refused');
    expect(res.report.removed).toEqual([
      { id: 'U1', kind: 'dip', part: '74LS08', from: ['main/u'] },
    ]);
    expect(res.report.added).toEqual([{ id: 'U2', kind: 'dip', part: '74LS32', from: ['main/u'] }]);
    expect(res.doc.parts).toEqual([{ id: 'U2', kind: 'dip', part: '74LS32' }]);
  });

  it('keeps resistors, takes a new LED colour, and reports no change for an unchanged schematic', () => {
    const base = newBreadboard(schematic(['g1']), lib, 'a.lcirb');
    const resistor: BbPart = { id: 'R1', kind: 'resistor', ohms: 330 };
    const doc = { ...base, parts: [...base.parts, resistor] };
    const same = updateFromSchematic(doc, schematic(['g1']), lib);
    if (!same.ok) throw new Error('refused');
    expect(same.doc).toEqual(doc);
    expect(same.report).toMatchObject({ added: [], removed: [], netsChanged: [] });

    const recolored = schematic(['g1']);
    recolored.components[1] = comp('l', 'led', { color: 'blue' });
    const res = updateFromSchematic(doc, recolored, lib);
    if (!res.ok) throw new Error('refused');
    expect(res.doc.parts).toContainEqual({ id: 'D1', kind: 'led', color: 'blue' });
    expect(res.doc.parts).toContainEqual(resistor);
  });
});
