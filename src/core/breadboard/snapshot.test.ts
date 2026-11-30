import { describe, expect, it } from 'vitest';
import { board, chipComp, chipDef, comp, pin, tapWire, wire } from '../model/testFixtures';
import type { Board, ChipDef, ChipLibrary, Component, Wire } from '../model/types';
import { builtinChipLibrary } from '../parts/packages';
import { takeSnapshot } from './snapshot';
import type { Snapshot } from './types';

const builtins = builtinChipLibrary();
const libWith = (...defs: ChipDef[]): ChipLibrary =>
  new Map([...builtins, ...defs.map((d): [string, ChipDef] => [d.id, d])]);

/** The endpoints of the net holding `endpoint`, as `part.pin`, sorted. */
function netOf(snap: Snapshot, endpoint: string): string[] {
  const net = snap.nets.find((n) => n.endpoints.some((e) => `${e.part}.${e.pin}` === endpoint));
  return net ? net.endpoints.map((e) => `${e.part}.${e.pin}`) : [];
}

const railOf = (snap: Snapshot, rail: 'VCC' | 'GND') =>
  snap.nets.find((n) => n.rail === rail)?.endpoints.map((e) => `${e.part}.${e.pin}`) ?? [];

function halfAdder(over: Partial<Board> = {}): Board {
  return board({
    components: [
      comp('sa', 'toggle', undefined, 'A'),
      comp('sb', 'toggle', undefined, 'B'),
      comp('g1', 'xor'),
      comp('g2', 'and'),
      comp('led1', 'led', { color: 'green' }, 'SUM'),
      comp('led2', 'led', undefined, 'CARRY'),
      comp('lbl', 'netlabel', undefined, 'SUM'),
    ],
    wires: [
      wire('w1', ['sa', 'y'], ['g1', 'a']),
      wire('w2', ['sa', 'y'], ['g2', 'a']),
      wire('w3', ['sb', 'y'], ['g1', 'b']),
      wire('w4', ['sb', 'y'], ['g2', 'b']),
      wire('w5', ['g1', 'y'], ['led1', 'a']),
      wire('w6', ['g2', 'y'], ['led2', 'a']),
      wire('w7', ['lbl', 'a'], ['g1', 'y']),
    ],
    ...over,
  });
}

describe('takeSnapshot', () => {
  it('packs a half adder and adds the implicit power leads', () => {
    const { snapshot: s, defaulted } = takeSnapshot(halfAdder(), builtins);
    expect(s.parts).toEqual([
      { id: 'U1', kind: 'dip', part: '74LS86', from: ['main/g1'] },
      { id: 'U2', kind: 'dip', part: '74LS08', from: ['main/g2'] },
      { id: 'S1', kind: 'switch', from: ['main/sa'] },
      { id: 'S2', kind: 'switch', from: ['main/sb'] },
      { id: 'D1', kind: 'led', color: 'green', from: ['main/led1'] },
      { id: 'D2', kind: 'led', color: 'red', from: ['main/led2'] },
    ]);
    expect(s.packing).toEqual([
      { path: 'main/g1', dip: 'U1', section: 1 },
      { path: 'main/g2', dip: 'U2', section: 1 },
    ]);
    expect(defaulted).toEqual([
      { key: 'and:2', part: '74LS08' },
      { key: 'xor:2', part: '74LS86' },
    ]);
    expect(railOf(s, 'VCC')).toEqual(['S1.3', 'S2.3', 'U1.14', 'U2.14']);
    expect(railOf(s, 'GND')).toEqual(['D1.K', 'D2.K', 'S1.1', 'S2.1', 'U1.7', 'U2.7']);
    expect(netOf(s, 'S1.2')).toEqual(['S1.2', 'U1.1', 'U2.1']);
    expect(netOf(s, 'S2.2')).toEqual(['S2.2', 'U1.2', 'U2.2']);
    expect(netOf(s, 'U2.3')).toEqual(['D2.A', 'U2.3']);
    expect(netOf(s, 'D1.A')).toEqual(['D1.A', 'U1.3']);
    expect(s.nets.find((n) => n.name === 'SUM')?.endpoints).toContainEqual({
      part: 'D1',
      pin: 'A',
    });
    expect(s.nets.map((n) => n.name)).toEqual(['VCC', 'GND', 'A', 'B', 'CARRY', 'SUM']);
    expect(s.skipped).toEqual([]);
  });

  it('takes the Parts list choice without reporting a default', () => {
    const { defaulted } = takeSnapshot(
      halfAdder({ partChoices: { 'and:2': '74LS08', 'xor:2': '74LS86' } }),
      builtins,
    );
    expect(defaulted).toEqual([]);
  });

  it('reads pin numbers off package chips placed directly, rails and constants included', () => {
    const b = board({
      components: [
        chipComp('u1', '74LS00', 'IC1'),
        chipComp('u2', '74LS00', 'IC2'),
        comp('v', 'vcc'),
        comp('k', 'constant', { value: 0 }),
      ],
      wires: [
        wire('w1', ['u1', '1Y'], ['u2', '1A']),
        wire('w2', ['v', 'p'], ['u1', '1B']),
        wire('w3', ['k', 'y'], ['u1', '2A']),
      ],
    });
    const s = takeSnapshot(b, builtins).snapshot;
    expect(s.parts.map((p) => [p.id, p.part, p.from])).toEqual([
      ['U1', '74LS00', ['main/u1']],
      ['U2', '74LS00', ['main/u2']],
    ]);
    expect(netOf(s, 'U1.3')).toEqual(['U1.3', 'U2.1']);
    expect(railOf(s, 'VCC')).toEqual(['U1.2', 'U1.14', 'U2.14']);
    expect(railOf(s, 'GND')).toEqual(['U1.4', 'U1.7', 'U2.7']);
    expect(s.packing).toEqual([]);
  });

  it('flattens a user chip used twice into two sets of parts', () => {
    const inv = chipDef({
      id: 'inv',
      name: 'Inv',
      pins: [pin('in', 'in', 'i', 0), pin('out', 'out', 'o', 1)],
      components: [comp('i', 'inport'), comp('n', 'not'), comp('o', 'outport')],
      wires: [wire('w1', ['i', 'y'], ['n', 'a']), wire('w2', ['n', 'y'], ['o', 'a'])],
    });
    const b = board({
      components: [
        comp('t', 'toggle'),
        chipComp('c1', 'inv', 'X'),
        chipComp('c2', 'inv', 'X'),
        comp('l', 'led'),
      ],
      wires: [
        wire('w1', ['t', 'y'], ['c1', 'in']),
        wire('w2', ['c1', 'out'], ['c2', 'in']),
        wire('w3', ['c2', 'out'], ['l', 'a']),
      ],
    });
    const s = takeSnapshot(b, libWith(inv)).snapshot;
    expect(s.packing).toEqual([
      { path: 'main/c1/n', dip: 'U1', section: 1 },
      { path: 'main/c2/n', dip: 'U1', section: 2 },
    ]);
    expect(s.parts[0]).toEqual({
      id: 'U1',
      kind: 'dip',
      part: '74LS04',
      from: ['main/c1/n', 'main/c2/n'],
    });
    expect(netOf(s, 'S1.2')).toEqual(['S1.2', 'U1.1']);
    expect(netOf(s, 'U1.2')).toEqual(['U1.2', 'U1.3']);
    expect(netOf(s, 'U1.4')).toEqual(['D1.A', 'U1.4']);
  });

  it('runs an 8-bit bus between two 245s as one net per bit', () => {
    const one = Array(8).fill('1').join(',');
    const bits = [0, 1, 2, 3, 4, 5, 6, 7];
    const b = board({
      components: [
        chipComp('x', '74LS245', 'REG'),
        chipComp('y', '74LS245', 'ALU'),
        comp('m', 'merge', { width: 8, splits: one }),
        comp('s', 'split', { width: 8, splits: one }),
        comp('bus', 'netlabel', undefined, 'BUS'),
      ],
      wires: [
        ...bits.map((k) => wire(`b${k}`, ['x', `B${k + 1}`], ['m', `i${k}`])),
        wire('wb', ['m', 'bus'], ['s', 'bus']),
        wire('wl', ['bus', 'a'], ['m', 'bus']),
        ...bits.map((k) => wire(`a${k}`, ['s', `o${k}`], ['y', `A${k + 1}`])),
      ],
    });
    const s = takeSnapshot(b, builtins).snapshot;
    for (const k of bits) {
      const net = s.nets.find((n) => n.name === `BUS[${k}]`);
      expect(net?.endpoints.map((e) => `${e.part}.${e.pin}`)).toEqual([
        `U1.${18 - k}`,
        `U2.${2 + k}`,
      ]);
    }
  });

  it('taps one bit off a wide bus and makes one part per bit of a wide toggle or LED', () => {
    const b = board({
      components: [
        comp('t', 'toggle', { width: 8 }),
        comp('l', 'led', { width: 8 }),
        comp('n', 'not'),
      ],
      wires: [
        wire('wb', ['t', 'y'], ['l', 'a']),
        tapWire('wt', ['n', 'a'], 'wb', { hi: 3, lo: 3 }),
      ],
    });
    const s = takeSnapshot(b, builtins).snapshot;
    expect(s.parts.filter((p) => p.kind === 'switch').map((p) => p.from[0])).toEqual(
      [0, 1, 2, 3, 4, 5, 6, 7].map((k) => `main/t[${k}]`),
    );
    expect(s.parts.find((p) => p.id === 'S4')?.from).toEqual(['main/t[3]']);
    expect(netOf(s, 'S4.2')).toEqual(['D4.A', 'S4.2', 'U1.1']);
    expect(netOf(s, 'S5.2')).toEqual(['D5.A', 'S5.2']);
  });

  it('keeps group-scoped labels apart and joins tunnels across groups', () => {
    const inGroup = (c: Component, group: string): Component => ({ ...c, group });
    const b = board({
      groups: [
        { id: 'g1', name: 'Left' },
        { id: 'g2', name: 'Right' },
      ],
      components: [
        inGroup(comp('ta', 'toggle'), 'g1'),
        inGroup(comp('la', 'led'), 'g1'),
        inGroup(comp('x1', 'netlabel', undefined, 'X'), 'g1'),
        inGroup(comp('x2', 'netlabel', undefined, 'X'), 'g1'),
        inGroup(comp('tb', 'toggle'), 'g2'),
        inGroup(comp('lb', 'led'), 'g2'),
        inGroup(comp('x3', 'netlabel', undefined, 'X'), 'g2'),
        inGroup(comp('x4', 'netlabel', undefined, 'X'), 'g2'),
        inGroup(comp('tc', 'toggle'), 'g1'),
        inGroup(comp('lc', 'led'), 'g2'),
        inGroup(comp('n1', 'tunnel', { name: 'T' }), 'g1'),
        inGroup(comp('n2', 'tunnel', { name: 'T' }), 'g2'),
      ],
      wires: [
        wire('w1', ['ta', 'y'], ['x1', 'a']),
        wire('w2', ['x2', 'a'], ['la', 'a']),
        wire('w3', ['tb', 'y'], ['x3', 'a']),
        wire('w4', ['x4', 'a'], ['lb', 'a']),
        wire('w5', ['tc', 'y'], ['n1', 'p']),
        wire('w6', ['n2', 'p'], ['lc', 'a']),
      ],
    });
    const s = takeSnapshot(b, builtins).snapshot;
    const named = (name: string) =>
      s.nets.find((n) => n.name === name)?.endpoints.map((e) => `${e.part}.${e.pin}`);
    expect(named('Left/X')).toEqual(['D1.A', 'S1.2']);
    expect(named('Right/X')).toEqual(['D2.A', 'S2.2']);
    expect(named('T')).toEqual(['D3.A', 'S3.2']);
  });

  it('lists what has no breadboard part, and leaves its pins out of nets', () => {
    const loop = chipDef({
      id: 'loop',
      name: 'Loop',
      pins: [],
      components: [chipComp('self', 'loop', 'L')],
    });
    const b = board({
      components: [
        comp('p', 'probe'),
        comp('c', 'clock'),
        comp('a3', 'and', { inputs: 3 }),
        comp('bf', 'buf'),
        comp('xn', 'xnor'),
        comp('ff', 'dff'),
        comp('in', 'inport'),
        comp('pu', 'pullup'),
        chipComp('gone', 'nowhere', 'G'),
        chipComp('l', 'loop', 'L'),
        comp('t', 'toggle'),
        comp('v', 'vcc'),
        comp('k', 'constant'),
      ],
      wires: [wire('w1', ['t', 'y'], ['p', 'a']), wire('w2', ['t', 'y'], ['a3', 'a'])],
    });
    const s = takeSnapshot(b, libWith(loop)).snapshot;
    expect(s.skipped).toEqual([
      { path: 'main/a3', reason: 'no 74LS package for 3-input AND' },
      { path: 'main/bf', reason: 'no 74LS package for BUF' },
      { path: 'main/c', reason: 'no breadboard part yet' },
      { path: 'main/ff', reason: 'no physical part' },
      { path: 'main/gone', reason: 'chip definition not found' },
      { path: 'main/in', reason: 'a port has no physical part' },
      { path: 'main/l/self', reason: 'chip contains itself' },
      { path: 'main/p', reason: 'no physical part' },
      { path: 'main/pu', reason: 'place a resistor on the breadboard' },
      { path: 'main/xn', reason: 'no 74LS package for 2-input XNOR' },
    ]);
    expect(s.parts.map((p) => p.id)).toEqual(['S1']);
    expect(netOf(s, 'S1.2')).toEqual([]);
  });

  it('wires an active-low LED from VCC and a to-ground button from GND', () => {
    const b = board({
      components: [comp('bt', 'button', { toGround: true }), comp('l', 'led', { activeLow: true })],
      wires: [wire('w1', ['bt', 'y'], ['l', 'a'])],
    });
    const s = takeSnapshot(b, builtins).snapshot;
    expect(netOf(s, 'SW1.2')).toEqual(['D1.K', 'SW1.2']);
    expect(railOf(s, 'VCC')).toEqual(['D1.A']);
    expect(railOf(s, 'GND')).toEqual(['SW1.1']);
  });

  it('gives the same snapshot for the same schematic, whatever the array order', () => {
    const b = halfAdder();
    const reversed = {
      ...b,
      components: [...b.components].reverse(),
      wires: [...b.wires].reverse(),
    };
    const first = takeSnapshot(b, builtins);
    expect(takeSnapshot(b, builtins)).toEqual(first);
    expect(takeSnapshot(reversed, builtins)).toEqual(first);
  });

  it('keeps identity through a rename and a regroup', () => {
    const before = takeSnapshot(halfAdder(), builtins).snapshot;
    const b = halfAdder();
    const renamed: Board = {
      ...b,
      groups: [{ id: 'grp', name: 'Adder' }],
      components: b.components.map((c) =>
        c.kind === 'netlabel' ? c : { ...c, label: `${c.label ?? c.id}-x`, group: 'grp' },
      ),
    };
    const after = takeSnapshot(renamed, builtins, before).snapshot;
    expect(after.parts).toEqual(before.parts);
    expect(after.packing).toEqual(before.packing);
    expect(after.nets.map((n) => n.endpoints)).toEqual(before.nets.map((n) => n.endpoints));
  });

  it('keeps designators and sections when gates come and go', () => {
    const nands = (ids: string[]): Board =>
      board({ components: [comp('t', 'toggle'), ...ids.map((id) => comp(id, 'nand'))] });
    const first = takeSnapshot(nands(['g1', 'g2', 'g3']), builtins).snapshot;
    expect(first.packing.map((g) => [g.path, g.dip, g.section])).toEqual([
      ['main/g1', 'U1', 1],
      ['main/g2', 'U1', 2],
      ['main/g3', 'U1', 3],
    ]);
    const removed = takeSnapshot(nands(['g1', 'g3']), builtins, first).snapshot;
    expect(removed.packing.map((g) => [g.path, g.dip, g.section])).toEqual([
      ['main/g1', 'U1', 1],
      ['main/g3', 'U1', 3],
    ]);
    const refilled = takeSnapshot(nands(['g1', 'g3', 'g10', 'g4']), builtins, removed).snapshot;
    expect(refilled.packing.map((g) => [g.path, g.dip, g.section])).toEqual([
      ['main/g1', 'U1', 1],
      ['main/g3', 'U1', 3],
      ['main/g4', 'U1', 2],
      ['main/g10', 'U1', 4],
    ]);
    const grown = takeSnapshot(nands(['g1', 'g3', 'g4', 'g10', 'g11']), builtins, refilled);
    expect(grown.snapshot.packing.at(-1)).toEqual({ path: 'main/g11', dip: 'U2', section: 1 });
    expect(grown.snapshot.parts.find((p) => p.id === 'S1')?.from).toEqual(['main/t']);
  });

  it('treats a package change as a new part with a new designator', () => {
    const one = (part: string) => board({ components: [chipComp('u', part, 'IC')] });
    const first = takeSnapshot(one('74LS08'), builtins).snapshot;
    const changed = takeSnapshot(one('74LS32'), builtins, first).snapshot;
    expect(changed.parts).toEqual([{ id: 'U2', kind: 'dip', part: '74LS32', from: ['main/u'] }]);
  });

  it('keeps wire order out of the result', () => {
    const b = halfAdder();
    const shuffled: Wire[] = [
      b.wires[3]!,
      b.wires[0]!,
      ...b.wires.slice(4),
      b.wires[2]!,
      b.wires[1]!,
    ];
    expect(takeSnapshot({ ...b, wires: shuffled }, builtins)).toEqual(takeSnapshot(b, builtins));
  });
});
