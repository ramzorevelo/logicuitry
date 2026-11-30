import { beforeEach, describe, expect, it } from 'vitest';
import { edit, h, halfAdder } from '../../core/breadboard/halfAdder.fixture';
import { BOARD_HEIGHT, boardWidth } from '../../core/breadboard/geometry';
import type { BbPart, Breadboard } from '../../core/breadboard/types';
import { board, comp, wire } from '../../core/model/testFixtures';
import { builtinChipLibrary } from '../../core/parts/packages';
import { breadboardKeyAction, dipSeatAt, unseated } from './breadboardEdit';
import { breadboardSessionOf, restoreBreadboardSession } from './breadboardDocument';
import { POWER_LOCK_NOTICE, useBreadboardStore } from './breadboardStore';

const st = () => useBreadboardStore.getState();
const doc = () => st().doc!;

/** The half adder with U1 back in the tray. */
function withU1InTray(): Breadboard {
  return edit(halfAdder(), {
    parts: (ps) => ps.map((p) => (p.id === 'U1' ? unseated(p) : p)),
  });
}

beforeEach(() => {
  st().close();
  st().adopt(withU1InTray(), null);
});

describe('seating', () => {
  it('seats a tray part as one undo step and selects it', () => {
    const u1 = doc().parts.find((p) => p.id === 'U1')!;
    st().startPlacing('U1');
    expect(st().tool).toBe('place');
    const seat = dipSeatAt(
      doc().boards,
      u1 as Extract<BbPart, { kind: 'dip' }>,
      { x: 6, y: 9.5 },
      0,
    )!;
    expect(seat).toMatchObject({ col: 3, rows: ['f', 'e'] });
    expect(st().seat({ ...u1, seat } as BbPart)).toBe(true);
    expect(st().tool).toBe('select');
    expect(st().selection).toEqual({ kind: 'part', id: 'U1' });
    expect(st().isDirty()).toBe(true);
    st().undo();
    expect(doc().parts.find((p) => p.id === 'U1')).not.toHaveProperty('seat');
    expect(st().isDirty()).toBe(false);
  });

  it('refuses a seat on held holes, with the reason and no change', () => {
    const before = doc();
    const u1 = doc().parts.find((p) => p.id === 'U1')!;
    const onU2: BbPart = {
      ...u1,
      seat: { board: 'B1', col: 13, rows: ['f', 'e'], rot: 0 },
    } as BbPart;
    expect(st().seat(onU2)).toBe(false);
    expect(st().notice).toMatch(/already holds U2 pin/);
    expect(doc()).toBe(before);
  });

  it('turns a DIP round on Rotate and returns a schematic part to the tray on Delete', () => {
    st().select({ kind: 'part', id: 'U2' });
    st().rotate();
    const u2 = doc().parts.find((p) => p.id === 'U2');
    expect(u2).toMatchObject({ seat: { rot: 180 } });
    st().deleteSelection();
    expect(doc().parts.find((p) => p.id === 'U2')).not.toHaveProperty('seat');
    expect(doc().parts.some((p) => p.id === 'U2')).toBe(true);
  });

  it('removes a resistor outright on Delete', () => {
    st().select({ kind: 'part', id: 'R1' });
    st().deleteSelection();
    expect(doc().parts.some((p) => p.id === 'R1')).toBe(false);
  });

  it('places a resistor hole then hole with the next free designator', () => {
    st().startResistor(1000);
    st().clickHole(h(10, 'g'));
    st().clickHole(h(10, 'T+'));
    expect(doc().parts.find((p) => p.id === 'R3')).toMatchObject({
      kind: 'resistor',
      ohms: 1000,
      legs: [h(10, 'g'), h(10, 'T+')],
    });
  });
});

describe('jumpers', () => {
  it('draws hole to hole with bends between, as one undo step', () => {
    st().setTool('jumper');
    st().clickHole(h(11, 'a'));
    st().addBend({ x: 10.5, y: 16.5 });
    st().clickHole(h(11, 'B-'));
    const added = doc().jumpers.at(-1)!;
    expect(added).toMatchObject({ a: h(11, 'a'), b: h(11, 'B-'), bends: [{ x: 10.5, y: 16.5 }] });
    expect(st().tool).toBe('jumper');
    const count = doc().jumpers.length;
    st().undo();
    expect(doc().jumpers.length).toBe(count - 1);
  });

  it('takes red from a VCC strip, black from GND, else the last colour', () => {
    const draw = (a: ReturnType<typeof h>, b: ReturnType<typeof h>) => {
      st().setTool('jumper');
      st().clickHole(a);
      st().clickHole(b);
      return doc().jumpers.at(-1)!.color;
    };
    expect(draw(h(1, 'T+'), h(1, 'j'))).toBe('red');
    expect(draw(h(2, 'B-'), h(2, 'a'))).toBe('black');
    st().setJumperColor('jA', 'green');
    expect(draw(h(11, 'g'), h(12, 'g'))).toBe('green');
  });

  it('refuses a jumper that starts in a held hole', () => {
    st().setTool('jumper');
    st().clickHole(h(13, 'e'));
    expect(st().legStart).toBeNull();
    expect(st().notice).toMatch(/already holds/);
  });

  it('puts bends back when the new curve crosses a lead', () => {
    const before = doc();
    expect(st().setJumperBends('jA', [{ x: 4, y: 13 }])).toBe(false);
    expect(st().notice).toMatch(/^Put back/);
    expect(doc()).toBe(before);
    expect(st().setJumperBends('jA', [{ x: 8, y: 11.5 }])).toBe(true);
    st().straighten('jA');
    expect(doc().jumpers.find((j) => j.id === 'jA')!.bends).toEqual([]);
  });
});

describe('power lock', () => {
  it('refuses connectivity edits while powered, keeps bends and colours live', () => {
    st().power();
    expect(st().powered).toBe(true);
    const before = doc();
    st().startPlacing('U1');
    expect(st().notice).toBe(POWER_LOCK_NOTICE);
    st().select({ kind: 'jumper', id: 'jA' });
    st().deleteSelection();
    expect(doc()).toBe(before);
    expect(st().moveJumperEnd('jA', 'a', h(11, 'd'))).toBe(false);
    st().setJumperColor('jA', 'blue');
    expect(st().setJumperBends('jA', [{ x: 8, y: 11.5 }])).toBe(true);
    expect(st().powered).toBe(true);
    st().undo();
    expect(st().powered).toBe(false);
  });

  it('clears the lock notice when power toggles', () => {
    st().power();
    st().startPlacing('U1');
    expect(st().notice).toBe(POWER_LOCK_NOTICE);
    st().power();
    expect(st().powered).toBe(false);
    expect(st().notice).toBeNull();
  });

  it('runs the half adder from the switches', () => {
    st().adopt(halfAdder(), null);
    st().power();
    expect(st().litLeds().size).toBe(0);
    st().flip('SW1');
    expect([...st().litLeds()]).toEqual(['D1']);
    st().flip('SW2');
    expect([...st().litLeds()]).toEqual(['D2']);
    expect(st().jumperSignals()!.get('jSum')).toBe('0');
  });
});

describe('update from schematic', () => {
  const lib = builtinChipLibrary();
  const schematic = board({
    id: 'sch-1',
    name: 'Adder',
    components: [comp('t', 'toggle'), comp('l', 'led'), comp('g1', 'and')],
    wires: [wire('w1', ['t', 'y'], ['g1', 'a'])],
  });

  it('refuses another schematic, naming the one it was built from', () => {
    const before = doc();
    st().update(schematic, lib);
    expect(st().notice).toContain('half-adder.lcirb');
    expect(st().notice).toContain('half-adder');
    expect(doc()).toBe(before);
  });

  it('is one undo step, snapshot included, and opens the report', () => {
    st().newFromSchematic(schematic, lib, 'adder.lcirb');
    const created = doc();
    const more = { ...schematic, components: [...schematic.components, comp('g2', 'or')] };
    st().update(more, lib);
    expect(st().report).not.toBeNull();
    expect(doc().snapshot).not.toBe(created.snapshot);
    st().undo();
    expect(doc()).toBe(created);
  });
});

describe('boards', () => {
  it('adds a board flush to the right of the rightmost one', () => {
    st().addBoard('full', true);
    expect(doc().boards[1]).toEqual({
      id: 'B2',
      size: 'full',
      at: { x: boardWidth('half'), y: 0 },
      railGap: true,
    });
  });

  it('moves a board with the bends of jumpers wholly on it, and refuses an overlap', () => {
    const bent = edit(halfAdder(), {
      jumpers: (js) => js.map((j) => (j.id === 'jA' ? { ...j, bends: [{ x: 8, y: 11.5 }] } : j)),
    });
    st().adopt(bent, null);
    expect(st().moveBoard('B1', { x: 0, y: BOARD_HEIGHT + 2 })).toBe(true);
    expect(doc().jumpers.find((j) => j.id === 'jA')!.bends).toEqual([
      { x: 8, y: 11.5 + BOARD_HEIGHT + 2 },
    ]);
    st().addBoard('half', false);
    expect(st().moveBoard('B2', { x: 1, y: BOARD_HEIGHT + 2 })).toBe(false);
    expect(st().notice).toMatch(/overlap/);
  });

  it('deletes only an empty board', () => {
    st().addBoard('half', false);
    st().deleteBoard('B1');
    expect(st().notice).toMatch(/empty/);
    st().deleteBoard('B2');
    expect(doc().boards.map((b) => b.id)).toEqual(['B1']);
  });
});

describe('no-op edits', () => {
  it('makes no undo step for a part dropped back on its own seat', () => {
    const u1 = doc().parts.find((p) => p.id === 'U1')!;
    const seat = { board: 'B1', col: 3, rows: ['f', 'e'], rot: 0 } as const;
    expect(st().seat({ ...u1, seat } as BbPart)).toBe(true);
    expect(st().past).toHaveLength(1);
    const before = doc();
    st().select(null);
    expect(st().seat({ ...u1, seat: { ...seat, rows: ['f', 'e'] } } as BbPart)).toBe(true);
    expect(st().past).toHaveLength(1);
    expect(doc()).toBe(before);
    expect(st().selection).toEqual({ kind: 'part', id: 'U1' });
  });

  it('skips a bend list that did not change and a board moved where it is', () => {
    const j = doc().jumpers[0]!;
    expect(st().setJumperBends(j.id, [...j.bends])).toBe(true);
    const b1 = doc().boards[0]!;
    expect(st().moveBoard(b1.id, { ...b1.at })).toBe(true);
    expect(st().past).toHaveLength(0);
    expect(st().isDirty()).toBe(false);
  });

  it('still records a real change', () => {
    const j = doc().jumpers[0]!;
    st().setJumperColor(j.id, j.color === 'red' ? 'blue' : 'red');
    expect(st().past).toHaveLength(1);
  });
});

describe('held push button', () => {
  it('is let go by cancel, powered or not', () => {
    st().press('SW9', true);
    st().cancel();
    expect(st().pressed['SW9']).toBe(false);
    st().power();
    expect(st().powered).toBe(true);
    st().press('SW9', true);
    st().releaseButtons();
    expect(st().pressed['SW9']).toBe(false);
    expect(st().powered).toBe(true);
  });
});

describe('breadboardKeyAction', () => {
  const k = (key: string, mods: Partial<KeyboardEvent> = {}) =>
    breadboardKeyAction({
      key,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      ...mods,
    });

  it('maps the breadboard grammar', () => {
    expect(k('1')).toBe('select');
    expect(k('2')).toBe('jumper');
    expect(k('w')).toBe('jumper');
    expect(k('r')).toBe('rotate');
    expect(k('Delete')).toBe('delete');
    expect(k('Backspace')).toBe('delete');
    expect(k(' ')).toBe('power');
    expect(k('.')).toBe('gateStep');
    expect(k('Escape')).toBe('cancel');
    expect(k('Home')).toBe('fit');
    expect(k('z', { ctrlKey: true })).toBe('undo');
    expect(k('Z', { ctrlKey: true, shiftKey: true })).toBe('redo');
    expect(k('y', { ctrlKey: true })).toBe('redo');
  });

  it('leaves the shell its keys', () => {
    for (const key of ['t', 'p', '3']) expect(k(key)).toBeNull();
    expect(k('e', { ctrlKey: true })).toBeNull();
    expect(k('s', { ctrlKey: true })).toBeNull();
  });
});

describe('session', () => {
  it('round-trips the breadboard with its dirty flag, behind the schematic', () => {
    st().setTool('jumper');
    st().clickHole(h(11, 'a'));
    st().clickHole(h(11, 'B-'));
    st().setView({ x: 3, y: 4, zoom: 20 });
    const saved = breadboardSessionOf(st());
    expect(saved.breadboard?.dirty).toBe(true);
    expect(saved.breadboard?.doc.view).toEqual({ x: 3, y: 4, zoom: 20 });
    const jumpers = doc().jumpers.length;
    st().close();
    expect(breadboardSessionOf(st())).toEqual({});
    expect(restoreBreadboardSession(saved)).toBe(true);
    expect(doc().jumpers.length).toBe(jumpers);
    expect(st().isDirty()).toBe(true);
    expect(st().front).toBe(false);
  });

  it('restores a clean session clean, and ignores a broken one', () => {
    const saved = breadboardSessionOf(st());
    expect(saved.breadboard?.dirty).toBe(false);
    st().close();
    restoreBreadboardSession(saved);
    expect(st().isDirty()).toBe(false);
    st().close();
    const broken = { breadboard: { doc: { ...doc0(), format: 'nope' }, dirty: false } };
    expect(restoreBreadboardSession(broken as never)).toBe(false);
    expect(st().doc).toBeNull();
  });
});

function doc0(): Breadboard {
  return halfAdder();
}
