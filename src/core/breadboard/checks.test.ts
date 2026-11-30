import { describe, expect, it } from 'vitest';
import { breadboardCheckRows, breadboardChecks } from './checks';
import { edit, h, halfAdder, jumper } from './halfAdder.fixture';
import type { BbPart, Breadboard } from './types';

const titles = (doc: Breadboard) => breadboardCheckRows(doc).map((r) => r.title);
const kinds = (doc: Breadboard) => breadboardCheckRows(doc).map((r) => r.kind);

const reseat = (doc: Breadboard, id: string, part: (p: BbPart) => BbPart) =>
  edit(doc, { parts: (ps) => ps.map((p) => (p.id === id ? part(p) : p)) });

const dropJumper = (doc: Breadboard, id: string) =>
  edit(doc, { jumpers: (js) => js.filter((j) => j.id !== id) });

describe('breadboard checks', () => {
  it('raises only the spare-gate rows on the clean half adder', () => {
    const rows = breadboardCheckRows(halfAdder());
    expect(rows.map((r) => [r.kind, r.severity, r.title, r.detail])).toEqual([
      [
        'spare',
        'info',
        'U1 74LS86: gates 2, 3, 4 spare',
        'Inputs open. On a breadboard tie them to VCC or GND.',
      ],
      [
        'spare',
        'info',
        'U2 74LS08: gates 2, 3, 4 spare',
        'Inputs open. On a breadboard tie them to VCC or GND.',
      ],
    ]);
    expect(rows[0]).toMatchObject({ components: ['U1'], keys: ['spare:U1'] });
  });

  it('drops a section from the spare row once its inputs are tied off', () => {
    const tied = edit(halfAdder(), {
      jumpers: (js) => [
        ...js,
        jumper('jt1', h(6, 'a'), h(7, 'B-')),
        jumper('jt2', h(7, 'a'), h(8, 'B-')),
      ],
    });
    expect(titles(tied)).toContain('U1 74LS86: gates 3, 4 spare');
  });

  it('reports a chip that does not straddle the channel', () => {
    const doc: Breadboard = {
      ...halfAdder(),
      boards: [...halfAdder().boards, { id: 'B2', size: 'half', at: { x: 32, y: 0 } }],
    };
    const off = edit(doc, {
      parts: (ps) => [
        ...ps,
        {
          id: 'U3',
          kind: 'dip',
          part: '74LS04',
          seat: { board: 'B2', col: 3, rows: ['j', 'g'], rot: 0 },
        },
      ],
    });
    const rows = breadboardCheckRows(off);
    expect(rows.find((r) => r.kind === 'straddle')).toMatchObject({
      title: 'U3 74LS04 does not straddle the channel',
      severity: 'error',
      keys: [],
    });
    expect(titles(off)).toContain('U3 74LS04 is not powered');
  });

  it('reports a chip seated backwards, naming its pins from the pinout', () => {
    const reversed = reseat(halfAdder(), 'U1', (p) =>
      p.kind === 'dip' ? { ...p, seat: { ...p.seat!, rot: 180 } } : p,
    );
    const row = breadboardCheckRows(reversed).find((r) => r.kind === 'backwards');
    expect(row).toMatchObject({
      title: 'U1 74LS86 looks seated backwards',
      detail: 'Pin 14 on GND, pin 7 on VCC.',
    });
    expect(kinds(reversed)).not.toContain('unpowered');
    const counter = edit(halfAdder(), {
      parts: (ps) => [
        ...ps.filter((p) => p.id !== 'U2'),
        {
          id: 'U2',
          kind: 'dip',
          part: '74LS161',
          seat: { board: 'B1', col: 13, rows: ['f', 'e'], rot: 0 },
        },
      ],
    });
    // A '161 has VCC on 16, which lands on the '08's VCC strip, and GND on 8.
    expect(titles(counter)).toContain('U2 74LS161 is not powered');
    expect(breadboardCheckRows(counter).find((r) => r.kind === 'unpowered')!.detail).toBe(
      'Pin 8 (GND) is off its rail.',
    );
  });

  it('reports a chip that is not powered, naming the pin off its rail', () => {
    const rows = breadboardCheckRows(dropJumper(halfAdder(), 'j3'));
    expect(rows.find((r) => r.kind === 'unpowered')).toMatchObject({
      title: 'U2 74LS08 is not powered',
      detail: 'Pin 14 (VCC) is off its rail.',
      severity: 'error',
    });
  });

  it('reports two nets joined, and a supply short', () => {
    const joined = edit(halfAdder(), {
      jumpers: (js) => [...js, jumper('jx', h(5, 'a'), h(15, 'a'))],
    });
    expect(titles(joined)).toContain('SUM and CARRY are joined on the breadboard');
    const short = edit(halfAdder(), {
      jumpers: (js) => [...js, jumper('jx', h(1, 'T+'), h(1, 'T-'))],
    });
    const row = breadboardCheckRows(short).find((r) => r.kind === 'joined')!;
    expect(row).toMatchObject({
      title: 'VCC and GND are joined on the breadboard',
      detail: 'A short across the supply.',
    });
  });

  it('warns of an LED with no series resistor, without claiming it burned', () => {
    const bare = reseat(
      halfAdder(),
      'D1',
      (p) => ({ ...p, legs: [h(23, 'c'), h(23, 'B-')] }) as BbPart,
    );
    const row = breadboardCheckRows(bare).find((r) => r.kind === 'ledResistor');
    expect(row).toMatchObject({
      title: 'D1 has no series resistor',
      severity: 'warning',
      keys: ['ledResistor:D1'],
    });
    expect(row!.detail).not.toMatch(/burn/i);
    const anodeSide = edit(bare, {
      jumpers: (js) => js.filter((j) => j.id !== 'jSum'),
      parts: (ps) => [
        ...ps,
        { id: 'R3', kind: 'resistor', ohms: 330, legs: [h(5, 'b'), h(23, 'b')] },
      ],
    });
    expect(kinds(anodeSide)).not.toContain('ledResistor');
  });

  it('warns of a push button whose input floats when released', () => {
    const button: BbPart = { id: 'BT1', kind: 'button', legs: [h(1, 'B+'), h(1, 'a')] };
    const bare = edit(halfAdder(), { parts: (ps) => [...ps, button] });
    expect(breadboardCheckRows(bare).find((r) => r.kind === 'buttonFloat')).toMatchObject({
      title: 'BT1: input floats when released',
      detail: 'Add a pull-down resistor.',
      severity: 'warning',
    });
    const pulled = edit(bare, {
      parts: (ps) => [
        ...ps,
        { id: 'R3', kind: 'resistor', ohms: 10_000, legs: [h(1, 'b'), h(2, 'B-')] },
      ],
    });
    expect(kinds(pulled)).not.toContain('buttonFloat');
  });

  it('warns of a lead on an unfed rail half', () => {
    const gapped: Breadboard = {
      ...halfAdder(),
      boards: [{ id: 'B1', size: 'full', at: { x: 0, y: 0 }, railGap: true }],
      parts: [{ id: 'R9', kind: 'resistor', ohms: 1000, legs: [h(40, 'T+'), h(40, 'j')] }],
      jumpers: [],
    };
    expect(breadboardCheckRows(gapped).find((r) => r.kind === 'railGap')).toMatchObject({
      title: 'R9 is on an unfed rail half',
      detail: 'T+ rail col 40: bridge the rail gap with a jumper.',
    });
    const bridged = { ...gapped, jumpers: [jumper('bridge', h(29, 'T+'), h(31, 'T+'))] };
    expect(kinds(bridged)).not.toContain('railGap');
  });

  it('lists parts still in the tray', () => {
    const tray = reseat(halfAdder(), 'U2', (p) => ({ id: p.id, kind: 'dip', part: '74LS08' }));
    expect(breadboardCheckRows(tray).find((r) => r.kind === 'unseated')).toMatchObject({
      title: 'U2 74LS08 is not seated',
      severity: 'info',
    });
  });

  it('sorts errors first and splits out hidden rows', () => {
    const doc = { ...dropJumper(halfAdder(), 'j3'), hiddenChecks: ['spare:U1'] };
    const { shown, hidden } = breadboardChecks(doc);
    expect(shown[0]!.severity).toBe('error');
    expect(hidden.map((r) => r.id)).toEqual(['spare:U1']);
    expect(shown.map((r) => r.id)).not.toContain('spare:U1');
  });
});
