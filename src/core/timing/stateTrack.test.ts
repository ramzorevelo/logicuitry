import { describe, expect, it } from 'vitest';
import { compile } from '../model/compile';
import type { ChipLibrary, StateMachine } from '../model/types';
import { board, comp, wire } from '../model/testFixtures';
import { NO_CAUSE, type NetChangeRecord } from '../sim/kernel';
import * as bv from '../value/busValue';
import { isStateTrackPath, stateLabeler, stateTrackPath } from './stateTrack';
import { buildTraceView, canonicalTrackForNet } from './traceView';

const noLib: ChipLibrary = new Map();

const machine = (over: Partial<StateMachine> = {}): StateMachine => ({
  id: 'm',
  name: 'M',
  bits: ['main/a', 'main/b'],
  states: [
    { name: 'IDLE', code: 0 },
    { name: 'RUN', code: 2 },
  ],
  ...over,
});

const rec = (time: number, net: number, value: bv.BusValue): NetChangeRecord => ({
  time,
  net,
  value,
  cause: NO_CAUSE,
});

describe('stateLabeler', () => {
  const label = (v: bv.BusValue, m = machine()) => stateLabeler(m)(v, m.bits.length).label;

  it('names a known code', () => {
    expect(label(bv.known(2, 2))).toBe('RUN');
  });

  it('shows an unnamed code as padded binary, MSB first', () => {
    expect(label(bv.known(1, 2))).toBe('01');
    expect(label(bv.known(3, 2))).toBe('11');
  });

  it('shows ? for an X or Z bit and keeps the known bits', () => {
    expect(label({ v: 2, x: 1, z: 0 })).toBe('1?');
    expect(label({ v: 0, x: 0, z: 2 })).toBe('?0');
    expect(label(bv.allX(2))).toBe('??');
  });

  it('does not name a code that has an unknown bit', () => {
    const r = stateLabeler(machine())({ v: 2, x: 1, z: 0 }, 2);
    expect(r.mixed).toBe(true);
    expect(r.label).not.toBe('RUN');
  });
});

describe('the state track of a board', () => {
  function fixture(m: StateMachine) {
    const b = {
      ...board({
        components: [comp('a', 'toggle'), comp('b', 'toggle'), comp('l1', 'led')],
        wires: [wire('w1', ['a', 'y'], ['l1', 'a'])],
      }),
      stateMachines: [m],
    };
    const c = compile(b, noLib);
    return {
      b,
      c,
      netA: c.primitives[c.pathToPrimitive.get('main/a')!]!.outputs[0]!,
      netB: c.primitives[c.pathToPrimitive.get('main/b')!]!.outputs[0]!,
    };
  }

  it('sits first, keyed so it cannot collide with a net path or lane row', () => {
    const { b, c } = fixture(machine());
    const view = buildTraceView(b, c, [], { t0: 0, t1: 100 });
    expect(view.tracks[0]!.path).toBe(stateTrackPath('m'));
    expect(view.tracks[0]!.kind).toBe('fsm');
    expect(view.tracks.slice(1).some((t) => isStateTrackPath(t.path))).toBe(false);
    expect(isStateTrackPath('main/a')).toBe(false);
    expect(canonicalTrackForNet(view.tracks, c).has(-1)).toBe(false);
  });

  it('is absent when the board has no record', () => {
    const { b, c } = fixture(machine());
    const plain = { ...b, stateMachines: undefined };
    expect(buildTraceView(plain, c, []).tracks.some((t) => t.kind === 'fsm')).toBe(false);
  });

  it('cuts segments at the union of the bit edges, transients included', () => {
    const { b, c, netA, netB } = fixture(machine());
    const records = [
      rec(0, netA, bv.known(0, 1)),
      rec(0, netB, bv.known(0, 1)),
      rec(100, netA, bv.known(1, 1)),
      rec(130, netB, bv.known(1, 1)),
    ];
    const track = buildTraceView(b, c, records, { t0: 0, t1: 200 }).tracks[0]!;
    expect(track.segments.map((s) => [s.t0, s.t1, s.label])).toEqual([
      [0, 100, 'IDLE'],
      [100, 130, 'RUN'],
      [130, 200, '11'],
    ]);
  });

  it('reads X before the first record', () => {
    const { b, c, netA } = fixture(machine());
    const track = buildTraceView(b, c, [rec(50, netA, bv.known(1, 1))], { t0: 0, t1: 100 })
      .tracks[0]!;
    expect(track.segments.map((s) => s.label)).toEqual(['??', '1?']);
  });

  it('treats a path that no longer resolves as X without throwing', () => {
    const { b, c, netA } = fixture(machine({ bits: ['main/a', 'main/gone'] }));
    const records = [rec(0, netA, bv.known(1, 1))];
    const track = buildTraceView(b, c, records, { t0: 0, t1: 100 }).tracks[0]!;
    expect(track.segments.map((s) => s.label)).toEqual(['1?']);
  });

  it('reads one lane of a wide net by path[i]', () => {
    const { b, c, netA } = fixture(machine({ bits: ['main/a[0]'], states: [] }));
    const records = [rec(0, netA, bv.known(1, 1))];
    expect(buildTraceView(b, c, records, { t0: 0, t1: 10 }).tracks[0]!.segments[0]!.label).toBe(
      '1',
    );
    const out = fixture(machine({ bits: ['main/a[5]'], states: [] }));
    const t = buildTraceView(out.b, out.c, [], { t0: 0, t1: 10 }).tracks[0]!;
    expect(t.segments[0]!.label).toBe('?');
  });

  it('reads a bare path to a wide net as X and picks a lane only with [i]', () => {
    const wide = {
      ...board({ components: [comp('d', 'toggle', { width: 4 })], wires: [] }),
      stateMachines: [machine({ bits: ['main/d'], states: [] })],
    };
    const c = compile(wide, noLib);
    const net = c.primitives[c.pathToPrimitive.get('main/d')!]!.outputs[0];
    expect(net).toBeDefined();
    expect(c.nets[net!]!.width).toBe(4);
    const value = bv.known(0b0100, 4);
    const label = (path: string) =>
      buildTraceView(
        { ...wide, stateMachines: [machine({ bits: [path], states: [] })] },
        c,
        [rec(0, net!, value)],
        { t0: 0, t1: 10 },
      ).tracks[0]!.segments[0]!.label;
    expect(label('main/d')).toBe('?');
    expect(label('main/d[2]')).toBe('1');
    expect(label('main/d[0]')).toBe('0');
  });
});
