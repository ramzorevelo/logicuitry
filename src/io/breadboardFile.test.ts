import { describe, expect, it } from 'vitest';
import type { Breadboard } from '../core/breadboard/types';
import { BREADBOARD_EXT, isDocumentName } from './docExtensions';
import { breadboardFileName, parseBoard, parseDocumentFile } from './boardFile';
import { parseDocument, serializeDocument } from './library';
import { CURRENT_VERSION } from './migrations';
import { validateDocument } from './validate';

const minimal = (): Breadboard => ({
  format: 'lcir.breadboard',
  formatVersion: 1,
  id: 'bb1',
  name: 'Half Adder',
  source: { file: 'adder.lcirb', boardId: 'b1' },
  snapshot: { parts: [], nets: [], packing: [], skipped: [] },
  timing: { mode: 'ideal', datasheet: 'typ', vendor: 'ti' },
  boards: [],
  parts: [],
  jumpers: [],
  view: { x: 0, y: 0, zoom: 1 },
});

const full = (): Breadboard => ({
  ...minimal(),
  snapshot: {
    parts: [
      { id: 'U1', kind: 'dip', part: '74LS08', from: ['main/g1'] },
      { id: 'D1', kind: 'led', color: 'red', from: ['main/l1'] },
    ],
    nets: [
      {
        name: 'VCC',
        rail: 'VCC',
        endpoints: [{ part: 'U1', pin: '14' }],
      },
    ],
    packing: [{ path: 'main/g1', dip: 'U1', section: 1 }],
    skipped: [{ path: 'main/c1', reason: 'clock' }],
  },
  boards: [
    { id: 'A', size: 'half', at: { x: 0, y: 0 } },
    { id: 'B', size: 'full', at: { x: 0, y: 20 }, railGap: true },
  ],
  parts: [
    {
      id: 'U1',
      kind: 'dip',
      part: '74LS08',
      seat: { board: 'A', col: 5, rows: ['e', 'f'], rot: 0 },
    },
    { id: 'S1', kind: 'switch', seat: { board: 'A', col: 20, row: 'a', rot: 180 } },
    { id: 'SW2', kind: 'button' },
    {
      id: 'D1',
      kind: 'led',
      color: 'red',
      legs: [
        { board: 'A', col: 30, row: 'a' },
        { board: 'A', col: 31, row: 'T-' },
      ],
    },
    { id: 'R1', kind: 'resistor', ohms: 330 },
  ],
  jumpers: [
    {
      id: 'J1',
      a: { board: 'A', col: 1, row: 'a' },
      b: { board: 'A', col: 5, row: 'T+' },
      bends: [{ x: 2.5, y: 1.5 }],
      color: 'green',
    },
  ],
  hiddenChecks: ['floating-input:U1'],
  view: { x: 10, y: -4, zoom: 1.5 },
});

describe('breadboard document', () => {
  it('has its own extension and version', () => {
    expect(isDocumentName(`adder${BREADBOARD_EXT}`)).toBe(true);
    expect(isDocumentName('ADDER.LCIRBB')).toBe(true);
    expect(isDocumentName('adder.lcirbx')).toBe(false);
    expect(CURRENT_VERSION['lcir.breadboard']).toBe(1);
    expect(breadboardFileName(minimal())).toBe('half-adder.lcirbb');
  });

  it('validates a minimal and a full document', () => {
    expect(validateDocument(minimal())).toEqual({ valid: true });
    expect(validateDocument(full())).toEqual({ valid: true });
  });

  it('rejects a bad jumper colour, a bad row and a missing field', () => {
    const colour = full();
    (colour.jumpers[0] as { color: string }).color = 'pink';
    expect(validateDocument(colour).valid).toBe(false);

    const row = full();
    (row.jumpers[0]!.a as { row: string }).row = 'k';
    expect(validateDocument(row).valid).toBe(false);

    const missing: Partial<Breadboard> = full();
    delete missing.view;
    expect(validateDocument(missing).valid).toBe(false);

    const badKind = full();
    (badKind.parts[1] as { kind: string }).kind = 'capacitor';
    expect(validateDocument(badKind).valid).toBe(false);
  });

  it('refuses duplicate ids and holes on a board that does not exist', () => {
    const parts = full();
    parts.parts.push({ id: 'U1', kind: 'resistor', ohms: 100 });
    const boards = full();
    boards.boards.push({ id: 'A', size: 'half', at: { x: 40, y: 0 } });
    const jumpers = full();
    jumpers.jumpers.push({ ...jumpers.jumpers[0]! });
    const seat = full();
    (seat.parts[0] as { seat: { board: string } }).seat.board = 'Z';
    const leg = full();
    (leg.jumpers[0]!.b as { board: string }).board = 'Z';
    for (const bad of [parts, boards, jumpers, seat, leg]) {
      expect(validateDocument(bad).valid).toBe(false);
    }
    const res = validateDocument(parts);
    expect(res.valid === false && res.errors[0]).toBe("/parts/5 reuses id 'U1'");
  });

  it('round-trips through serialize and parse', () => {
    const doc = full();
    expect(parseDocument(serializeDocument(doc))).toEqual(doc);
  });

  it('opens as the breadboard kind and leaves other kinds alone', () => {
    const opened = parseDocumentFile(serializeDocument(full()));
    expect(opened.kind).toBe('breadboard');
    if (opened.kind === 'breadboard') expect(opened.doc.id).toBe('bb1');
    expect(() => parseBoard(serializeDocument(full()))).toThrow('not a board');
  });

  it('rejects an unknown token rather than calling it a lesson', () => {
    const text = JSON.stringify({ ...minimal(), format: 'lcir.mystery' });
    expect(() => parseDocumentFile(text)).toThrow();
    try {
      parseDocumentFile(text);
    } catch (e) {
      expect((e as Error).message).not.toMatch(/lesson/i);
    }
  });
});
