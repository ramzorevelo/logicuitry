import { describe, expect, it } from 'vitest';
import { compile } from '../model/compile';
import type { ChipLibrary } from '../model/types';
import { board, comp, srLatchDef, wire } from '../model/testFixtures';
import { toString } from '../value/busValue';
import { IDEAL_DELAY_PS, idealDelay, datasheetDelay } from './delay';
import { OSC_EVENT_LIMIT, Simulator } from './kernel';

const lib = (...defs: ReturnType<typeof srLatchDef>[]): ChipLibrary =>
  new Map(defs.map((d) => [d.id, d]));

function srBoard() {
  return board({
    components: [
      comp('t1', 'toggle', undefined, 'SN'),
      comp('t2', 'toggle', undefined, 'RN'),
      { ...comp('u1', 'chip', undefined, 'U1'), defId: 'sr-latch' },
      comp('p1', 'probe', undefined, 'Q'),
      comp('p2', 'probe', undefined, 'QN'),
    ],
    wires: [
      wire('w1', ['t1', 'y'], ['u1', 'sn']),
      wire('w2', ['t2', 'y'], ['u1', 'rn']),
      wire('w3', ['u1', 'q'], ['p1', 'a']),
      wire('w4', ['u1', 'qn'], ['p2', 'a']),
    ],
  });
}

const q = (sim: Simulator) => toString(sim.netValueByPath('main/Q'), 1);
const qn = (sim: Simulator) => toString(sim.netValueByPath('main/QN'), 1);

describe('kernel: SR latch from NANDs', () => {
  it('powers on to all-X and holds X with both inputs inactive', () => {
    const sim = new Simulator(compile(srBoard(), lib(srLatchDef())), idealDelay);
    sim.setToggle('main/SN', true);
    sim.setToggle('main/RN', true);
    const report = sim.settle();
    expect(report.settled).toBe(true);
    // Cross-coupled X cannot resolve itself: initialization is required.
    expect(q(sim)).toBe('X');
    expect(qn(sim)).toBe('X');
  });

  it('set, hold, reset sequence behaves like the truth table', () => {
    const sim = new Simulator(compile(srBoard(), lib(srLatchDef())), idealDelay);
    sim.powerOn();

    sim.setToggle('main/SN', false); // assert set (active low), rn stays 0 too
    sim.setToggle('main/RN', true);
    expect(sim.settle().settled).toBe(true);
    expect(q(sim)).toBe('1');
    expect(qn(sim)).toBe('0');

    sim.setToggle('main/SN', true); // release set: hold
    expect(sim.settle().settled).toBe(true);
    expect(q(sim)).toBe('1');

    sim.setToggle('main/RN', false); // assert reset
    expect(sim.settle().settled).toBe(true);
    expect(q(sim)).toBe('0');
    expect(qn(sim)).toBe('1');
  });

  it('replays byte-identically: same scenario, same trace', () => {
    const run = () => {
      const sim = new Simulator(compile(srBoard(), lib(srLatchDef())), idealDelay);
      sim.powerOn();
      sim.setToggle('main/SN', false);
      sim.setToggle('main/RN', true);
      sim.settle();
      sim.setToggle('main/SN', true);
      sim.settle();
      sim.setToggle('main/RN', false);
      sim.settle();
      return JSON.stringify(sim.traceRecords());
    };
    expect(run()).toBe(run());
  });

  it('releasing both async inputs simultaneously oscillates and is reported', () => {
    const sim = new Simulator(compile(srBoard(), lib(srLatchDef())), idealDelay);
    sim.setToggle('main/SN', false);
    sim.setToggle('main/RN', false);
    expect(sim.settle().settled).toBe(true);
    expect(q(sim)).toBe('1'); // both asserted: both outputs forced high
    expect(qn(sim)).toBe('1');

    sim.setToggle('main/SN', true);
    sim.setToggle('main/RN', true); // classic race: 11 -> 00 -> 11 -> ...
    const report = sim.settle();
    expect(report.settled).toBe(false);
    expect(report.eventsProcessed).toBeGreaterThan(OSC_EVENT_LIMIT);
    expect(report.oscillation!.nets.length).toBeGreaterThan(0);
    expect(report.oscillation!.primitives.length).toBeGreaterThan(0);
  });

  it('single delta-steps expose the gate-by-gate ripple', () => {
    const sim = new Simulator(compile(srBoard(), lib(srLatchDef())), idealDelay);
    sim.setToggle('main/SN', true);
    sim.setToggle('main/RN', true);
    sim.settle();
    sim.setToggle('main/SN', false);
    const steps: number[] = [];
    for (let r = sim.deltaStep(); r; r = sim.deltaStep()) steps.push(r.changedNets.length);
    expect(steps.length).toBeGreaterThan(1); // ripple, not a single jump
    expect(q(sim)).toBe('1');
  });
});

describe('kernel: cause edges', () => {
  // toggle -> not -> not chain: each net change should carry its input edge.
  function chainBoard() {
    return board({
      components: [
        comp('t1', 'toggle', undefined, 'A'),
        comp('n1', 'not'),
        comp('n2', 'not'),
        comp('p1', 'probe', undefined, 'Y'),
      ],
      wires: [
        wire('w1', ['t1', 'y'], ['n1', 'a']),
        wire('w2', ['n1', 'y'], ['n2', 'a']),
        wire('w3', ['n2', 'y'], ['p1', 'a']),
      ],
    });
  }

  it('propagates the causing net edge per hop; user actions carry NO_CAUSE', () => {
    const compiled = compile(chainBoard(), lib());
    const sim = new Simulator(compiled, idealDelay);
    sim.powerOn();
    sim.setToggle('main/A', true);
    sim.settle();
    const aNet = compiled.primitives[compiled.pathToPrimitive.get('main/A')!]!.outputs[0]!;
    const n1Net = compiled.primitives[compiled.pathToPrimitive.get('main/n1')!]!.outputs[0]!;
    const yNet = compiled.pathToNet.get('main/Y')!;
    const records = sim.traceRecords().filter((r) => r.time > 0);
    const aRec = records.find((r) => r.net === aNet)!;
    const n1Rec = records.find((r) => r.net === n1Net)!;
    const yRec = records.find((r) => r.net === yNet)!;
    // The toggle's own edge is a user action, not a propagated one.
    expect(aRec.cause.net).toBe(-1);
    // Each downstream hop points back at the immediately-upstream edge.
    expect(n1Rec.cause).toEqual({ net: aNet, time: aRec.time });
    expect(yRec.cause).toEqual({ net: n1Net, time: n1Rec.time });
  });
});

describe('kernel: DFF with clock (divide-by-two)', () => {
  function divBoard(periodPs = 10) {
    return board({
      components: [
        comp('clk', 'clock', { periodPs }, 'CLK'),
        comp('rst', 'toggle', { initial: true }, 'RSTN'),
        comp('ff', 'dff', { asyncClear: true }, 'FF'),
        comp('p1', 'probe', undefined, 'Q'),
      ],
      wires: [
        wire('w1', ['clk', 'y'], ['ff', 'clk']),
        wire('w2', ['rst', 'y'], ['ff', 'clr']),
        wire('w3', ['ff', 'qn'], ['ff', 'd']),
        wire('w4', ['ff', 'q'], ['p1', 'a']),
      ],
    });
  }

  it('X until cleared, then toggles once per rising edge', () => {
    const sim = new Simulator(compile(divBoard(), lib()), idealDelay);
    sim.powerOn();
    expect(q(sim)).toBe('X'); // no initialization yet: the teaching moment

    sim.setToggle('main/RSTN', false);
    sim.settle();
    expect(q(sim)).toBe('0');
    sim.setToggle('main/RSTN', true);
    sim.settle();

    // Collect q transitions over several clock periods of continuous run.
    const seen: string[] = [q(sim)];
    sim.start();
    const stopAt = sim.time + 45;
    while (sim.pendingEvents > 0 && sim.time < stopAt) {
      sim.deltaStep();
      const cur = q(sim);
      if (seen[seen.length - 1] !== cur) seen.push(cur);
    }
    expect(seen.join('')).toMatch(/^(01)+0?$|^(10)+1?$/); // strict alternation
    expect(seen.length).toBeGreaterThanOrEqual(3);
  });

  it('datasheet mode: q edges lag clock edges by the 74LS74 clk->q figures', () => {
    const period = 100_000;
    const compiled = compile(divBoard(period), lib());
    const sim = new Simulator(compiled, datasheetDelay('typ'));
    sim.powerOn();
    sim.setToggle('main/RSTN', false);
    sim.settle();
    sim.setToggle('main/RSTN', true);
    sim.settle();

    const runStart = sim.time;
    sim.start();
    sim.runUntil(sim.time + 5 * period);

    const qNet = compiled.pathToNet.get('main/Q')!;
    const clkNet =
      compiled.pathToNet.get('main/CLK') ??
      compiled.primitives[compiled.pathToPrimitive.get('main/CLK')!]!.outputs[0]!;
    const records = sim.traceRecords();
    const rises = records.filter((r) => r.net === clkNet && r.value.v === 1).map((r) => r.time);
    const qChanges = records.filter(
      (r) => r.net === qNet && (r.value.x | r.value.z) === 0 && r.time > runStart,
    );
    expect(qChanges.length).toBeGreaterThanOrEqual(3);
    for (const change of qChanges) {
      const edge = [...rises].reverse().find((t) => t < change.time);
      if (edge === undefined) continue;
      // tPLH(typ) 13ns for q rising, tPHL(typ) 25ns for q falling.
      expect(change.time - edge).toBe(change.value.v === 1 ? 13_000 : 25_000);
    }
  });
});

describe('kernel: width-N toggle', () => {
  function toggleBoard(width: number, params?: Record<string, unknown>) {
    return board({
      components: [
        comp('t', 'toggle', { width, ...params }, 'T'),
        comp('p', 'probe', { width }, 'P'),
      ],
      wires: [wire('w1', ['t', 'y'], ['p', 'a'])],
    });
  }

  it('setToggleValue drives an arbitrary width-4 value', () => {
    const sim = new Simulator(compile(toggleBoard(4), lib()), idealDelay);
    sim.powerOn();
    sim.setToggleValue('main/T', 0b1011);
    sim.settle();
    expect(toString(sim.netValueByPath('main/P'), 4)).toBe('1011');
  });

  it('getPrimitiveState reads back what setToggleValue/setPrimitiveState just set', () => {
    const sim = new Simulator(compile(toggleBoard(4), lib()), idealDelay);
    sim.powerOn();
    expect(sim.getPrimitiveState('main/T')).toEqual({ value: 0 });
    sim.setToggleValue('main/T', 0b1011);
    expect(sim.getPrimitiveState('main/T')).toEqual({ value: 0b1011 });
  });

  it('setToggle at width 1 stays byte-identical to a boolean-initial board', () => {
    const simNew = new Simulator(compile(toggleBoard(1), lib()), idealDelay);
    simNew.powerOn();
    simNew.setToggle('main/T', true);
    simNew.settle();

    const simOld = new Simulator(compile(toggleBoard(1, { initial: true }), lib()), idealDelay);
    simOld.powerOn();
    simOld.settle();

    expect(toString(simNew.netValueByPath('main/P'), 1)).toBe('1');
    expect(toString(simOld.netValueByPath('main/P'), 1)).toBe('1');
  });
});

describe('kernel: index-keyed primitive addressing', () => {
  // Label sharing puts two components on one path, and pathToPrimitive is
  // last-write-wins, so a caller holding a specific component must address it
  // by index or it silently drives the other one.
  function sharedLabelBoard() {
    return board({
      components: [comp('t', 'toggle', undefined, 'A'), comp('p', 'probe', undefined, 'A')],
      wires: [wire('w1', ['t', 'y'], ['p', 'a'])],
    });
  }

  it('addresses the switch by index even when a probe shares its label', () => {
    const compiled = compile(sharedLabelBoard(), lib());
    const sim = new Simulator(compiled, idealDelay);
    sim.powerOn();
    const pi = compiled.componentToPrimitive.get('main/t')!;
    expect(sim.primitiveStateAt(pi)).toEqual({ value: 0 });
    sim.setPrimitiveStateAt(pi, { value: 1 });
    sim.settle();
    expect(sim.primitiveStateAt(pi)).toEqual({ value: 1 });
    expect(toString(sim.netValueByPath('main/A'), 1)).toBe('1');
  });

  it('rejects an out-of-range primitive index', () => {
    const sim = new Simulator(compile(sharedLabelBoard(), lib()), idealDelay);
    sim.powerOn();
    expect(() => sim.primitiveStateAt(99)).toThrow();
    expect(() => sim.setPrimitiveStateAt(-1, {})).toThrow();
  });
});

describe('kernel: stepToNextEvent', () => {
  function clockBoard() {
    return board({
      components: [
        comp('c', 'clock', { periodPs: 10_000 }, 'CLK'),
        comp('p', 'probe', undefined, 'Q'),
      ],
      wires: [wire('w1', ['c', 'y'], ['p', 'a'])],
    });
  }

  function combinationalBoard() {
    return board({
      components: [comp('t', 'toggle', undefined, 'A'), comp('p', 'probe', undefined, 'Q')],
      wires: [wire('w1', ['t', 'y'], ['p', 'a'])],
    });
  }

  it('advances time to the next clock edge while paused', () => {
    const sim = new Simulator(compile(clockBoard(), lib()), idealDelay);
    sim.powerOn();
    expect(sim.pendingEvents).toBe(0); // settled: a bare deltaStep would do nothing
    expect(sim.deltaStep()).toBeNull();

    const t0 = sim.time;
    sim.stepToNextEvent();
    expect(sim.time).toBeGreaterThan(t0);
  });

  it('keeps stepping without ever entering free run', () => {
    const sim = new Simulator(compile(clockBoard(), lib()), idealDelay);
    sim.powerOn();
    const times: number[] = [];
    for (let i = 0; i < 6; i++) {
      sim.stepToNextEvent();
      times.push(sim.time);
    }
    // Monotonic, and the clock actually toggled somewhere along the way.
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(times[times.length - 1]).toBeGreaterThan(0);
    expect(sim.traceRecords().length).toBeGreaterThan(0);
  });

  it('reports nothing to step on a settled combinational board', () => {
    const sim = new Simulator(compile(combinationalBoard(), lib()), idealDelay);
    sim.powerOn();
    expect(sim.canStep).toBe(false);
    const t0 = sim.time;
    sim.stepToNextEvent();
    expect(sim.time).toBe(t0);
  });

  it('reports something to step once a clock is present', () => {
    const sim = new Simulator(compile(clockBoard(), lib()), idealDelay);
    sim.powerOn();
    expect(sim.canStep).toBe(true);
  });
});

describe('kernel: setPrimitiveParamsAt', () => {
  function constBoard(value: number) {
    return board({
      components: [
        comp('k', 'constant', { width: 4, value }),
        comp('p', 'probe', { width: 4 }, 'Y'),
      ],
      wires: [wire('w1', ['k', 'y'], ['p', 'a'])],
    });
  }

  it('a live value patch reaches the net without a power cycle', () => {
    const compiled = compile(constBoard(5), lib());
    const sim = new Simulator(compiled, idealDelay);
    sim.powerOn();
    expect(toString(sim.netValueByPath('main/Y'), 4)).toBe('0101');
    const before = sim.time;
    const pi = compiled.componentToPrimitive.get('main/k')!;
    sim.setPrimitiveParamsAt(pi, { value: 10 });
    sim.settle();
    expect(toString(sim.netValueByPath('main/Y'), 4)).toBe('1010');
    // The point of the live path: sim time advances by the delay, it does not
    // restart from 0 the way powerOn would.
    expect(sim.time).toBeGreaterThan(before);
  });

  it('leaves params the patch did not name alone', () => {
    const compiled = compile(constBoard(3), lib());
    const sim = new Simulator(compiled, idealDelay);
    sim.powerOn();
    const pi = compiled.componentToPrimitive.get('main/k')!;
    sim.setPrimitiveParamsAt(pi, { value: 12 });
    sim.settle();
    // width survived the patch, so the net is still 4 bits wide
    expect(toString(sim.netValueByPath('main/Y'), 4)).toBe('1100');
  });

  it('rejects an out-of-range primitive index', () => {
    const sim = new Simulator(compile(constBoard(1), lib()), idealDelay);
    sim.powerOn();
    expect(() => sim.setPrimitiveParamsAt(99, { value: 0 })).toThrow();
  });
});

describe('kernel: same-timestamp inputs on a clocked primitive', () => {
  // Two switches whose changes land in one time slice, in either queue order:
  // the queue orders same-time events by primitive index, so the switch
  // listed first is the one whose event is queued first.
  function counterBoard(clockFirst: boolean) {
    const clk = comp('clk', 'toggle', undefined, 'CLK');
    const load = comp('ld', 'toggle', undefined, 'LOAD');
    return board({
      components: [
        ...(clockFirst ? [clk, load] : [load, clk]),
        comp('d', 'constant', { value: 9, width: 4 }),
        comp('u', 'counter', { width: 4, clear: 'none', hasLoad: true }),
        comp('p', 'probe', { width: 4 }, 'Q'),
      ],
      wires: [
        wire('w1', ['clk', 'y'], ['u', 'clk']),
        wire('w2', ['ld', 'y'], ['u', 'load']),
        wire('w3', ['d', 'y'], ['u', 'd']),
        wire('w4', ['u', 'q'], ['p', 'a']),
      ],
    });
  }

  for (const clockFirst of [true, false]) {
    it(`samples load before the edge with the ${clockFirst ? 'clock' : 'load'} event first`, () => {
      const sim = new Simulator(compile(counterBoard(clockFirst), lib()), idealDelay);
      sim.powerOn();
      sim.setToggle('main/LOAD', true);
      sim.settle();
      sim.setToggle('main/CLK', true);
      sim.settle();
      expect(toString(sim.netValueByPath('main/Q'), 4)).toBe('1001');

      // Clock rises as load falls: load was still high just before the edge.
      sim.setToggle('main/CLK', false);
      sim.settle();
      sim.setToggle('main/CLK', true);
      sim.setToggle('main/LOAD', false);
      sim.settle();
      expect(toString(sim.netValueByPath('main/Q'), 4)).toBe('1001');

      // Clock rises as load rises: load was low, so this edge counts.
      sim.setToggle('main/CLK', false);
      sim.settle();
      sim.setToggle('main/LOAD', true);
      sim.setToggle('main/CLK', true);
      sim.settle();
      expect(toString(sim.netValueByPath('main/Q'), 4)).toBe('1010');
    });
  }
});

describe('kernel: SR latch block', () => {
  function srBlockBoard(form: 'nor' | 'nand') {
    return board({
      components: [
        comp('s', 'toggle', undefined, 'S'),
        comp('r', 'toggle', undefined, 'R'),
        comp('u', 'srlatch', { form }),
        comp('p1', 'probe', undefined, 'Q'),
        comp('p2', 'probe', undefined, 'QN'),
      ],
      wires: [
        wire('w1', ['s', 'y'], ['u', 's']),
        wire('w2', ['r', 'y'], ['u', 'r']),
        wire('w3', ['u', 'q'], ['p1', 'a']),
        wire('w4', ['u', 'qn'], ['p2', 'a']),
      ],
    });
  }

  it('ideal mode: settles and single-steps to the set state', () => {
    const sim = new Simulator(compile(srBlockBoard('nor'), lib()), idealDelay);
    sim.powerOn();
    expect(q(sim)).toBe('X');
    sim.setToggle('main/S', true);
    let steps = 0;
    while (sim.stepToNextEvent()) steps++;
    expect(steps).toBeGreaterThan(0);
    expect([q(sim), qn(sim)]).toEqual(['1', '0']);
  });

  for (const [form, fall, rise] of [
    ['nor', 10_000, 20_000],
    ['nand', 19_000, 9_000],
  ] as const) {
    it(`datasheet mode, ${form} form: outputs move by the derived latch figures`, () => {
      const compiled = compile(srBlockBoard(form), lib());
      const sim = new Simulator(compiled, datasheetDelay('typ'));
      sim.powerOn();
      // Establish reset first, then set, timing the set from the S net edge.
      const inactive = form === 'nand';
      sim.setToggle('main/S', inactive);
      sim.setToggle('main/R', !inactive);
      sim.settle();
      sim.setToggle('main/R', inactive);
      sim.settle();
      const from = sim.time;
      sim.setToggle('main/S', !inactive);
      sim.settle();
      const sNet = compiled.pathToNet.get('main/S') ?? compiled.primitives[0]!.outputs[0]!;
      const records = sim.traceRecords().filter((r) => r.time >= from);
      const sEdge = records.find((r) => r.net === sNet)!.time;
      const at = (path: string) =>
        records.find((r) => r.net === compiled.pathToNet.get(path))!.time - sEdge;
      expect(at('main/QN')).toBe(fall);
      expect(at('main/Q')).toBe(rise);
    });
  }
});

describe('kernel: transport delay with tPLH != tPHL', () => {
  function andBoard() {
    return board({
      components: [
        comp('ta', 'toggle', undefined, 'A'),
        comp('tb', 'toggle', undefined, 'B'),
        comp('g', 'and'),
        comp('p', 'probe', undefined, 'Y'),
      ],
      wires: [
        wire('w1', ['ta', 'y'], ['g', 'a']),
        wire('w2', ['tb', 'y'], ['g', 'b']),
        wire('w3', ['g', 'y'], ['p', 'a']),
      ],
    });
  }

  function pulseA(column: 'typ' | 'max', widthPs: number) {
    const compiled = compile(andBoard(), lib());
    const sim = new Simulator(compiled, datasheetDelay(column));
    sim.powerOn();
    sim.setToggle('main/A', true);
    sim.setToggle('main/B', true);
    sim.settle();
    sim.runUntil(100_000);
    sim.setToggle('main/A', false);
    sim.runUntil(100_000 + widthPs);
    sim.setToggle('main/A', true);
    sim.runUntil(400_000);
    const yNet = compiled.pathToNet.get('main/Y')!;
    const edges = sim
      .traceRecords()
      .filter((r) => r.net === yNet && r.time >= 100_000)
      .map((r) => [r.time, toString(r.value, 1)]);
    return { y: toString(sim.netValueByPath('main/Y'), 1), edges, pending: sim.pendingEvents };
  }

  it('a pulse shorter than tPHL - tPLH leaves the output at its last-issued value', () => {
    // max: tPHL 20 ns lands after tPLH 15 ns from 4 ns later; the stale 0 must not win.
    expect(pulseA('max', 4_000)).toEqual({ y: '1', edges: [], pending: 0 });
    expect(pulseA('typ', 1_000)).toEqual({ y: '1', edges: [], pending: 0 });
  });

  it('a pulse longer than the difference still shows as a real glitch', () => {
    // typ: A moves 10 ns after each toggle (unbound fallback), then Y takes 10 / 8 ns.
    expect(pulseA('typ', 3_000)).toEqual({
      y: '1',
      edges: [
        [120_000, '0'],
        [121_000, '1'],
      ],
      pending: 0,
    });
  });

  it('replays identically', () => {
    expect(pulseA('max', 4_000)).toEqual(pulseA('max', 4_000));
  });
});

describe('kernel: datasheet delay follows the input that moved', () => {
  // 74LS153 typ: data to Y 10 / 17 ns, select to Y 19 / 25 ns.
  function muxBoard() {
    return board({
      components: [
        comp('t0', 'toggle', undefined, 'D0'),
        comp('t1', 'toggle', undefined, 'D1'),
        comp('ts', 'toggle', undefined, 'S0'),
        comp('ts1', 'toggle', undefined, 'S1'),
        comp('m', 'mux', { selectBits: 2 }),
        comp('p', 'probe', undefined, 'Y'),
      ],
      wires: [
        wire('w0', ['t0', 'y'], ['m', 'd0']),
        wire('w1', ['t1', 'y'], ['m', 'd1']),
        wire('ws', ['ts', 'y'], ['m', 's0']),
        wire('ws1', ['ts1', 'y'], ['m', 's1']),
        wire('wy', ['m', 'y'], ['p', 'a']),
      ],
    });
  }

  it('a data edge takes the data row, a select edge the select row', () => {
    const compiled = compile(muxBoard(), lib());
    const sim = new Simulator(compiled, datasheetDelay('typ'));
    sim.powerOn();
    sim.setToggle('main/S1', false);
    sim.settle();
    const yNet = compiled.pathToNet.get('main/Y')!;
    const outNet = (path: string) =>
      compiled.primitives[compiled.pathToPrimitive.get(path)!]!.outputs[0]!;
    const edgeToY = (change: () => void, from: number) => {
      const t0 = sim.time;
      change();
      sim.settle();
      const recs = sim.traceRecords().filter((r) => r.time > t0);
      return recs.find((r) => r.net === yNet)!.time - recs.find((r) => r.net === from)!.time;
    };
    // Y follows D0, then D1 once S0 rises, then D0 again.
    expect(edgeToY(() => sim.setToggle('main/D0', true), outNet('main/D0'))).toBe(10_000);
    expect(edgeToY(() => sim.setToggle('main/S0', true), outNet('main/S0'))).toBe(25_000);
    expect(edgeToY(() => sim.setToggle('main/D1', true), outNet('main/D1'))).toBe(10_000);
    expect(edgeToY(() => sim.setToggle('main/D1', false), outNet('main/D1'))).toBe(17_000);
    expect(edgeToY(() => sim.setToggle('main/S0', false), outNet('main/S0'))).toBe(19_000);
  });
});

describe('kernel: fightingNets', () => {
  /** Two tristates onto one net Y, each with its own data and enable switch. */
  function fightBoard(withData = true) {
    const b = board({
      components: [
        comp('a1', 'toggle', undefined, 'A1'),
        comp('a2', 'toggle', undefined, 'A2'),
        comp('e1', 'toggle', undefined, 'E1'),
        comp('e2', 'toggle', undefined, 'E2'),
        comp('t1', 'tristate'),
        comp('t2', 'tristate'),
        comp('y', 'led', undefined, 'Y'),
      ],
      wires: [
        ...(withData ? [wire('w1', ['a1', 'y'], ['t1', 'a'])] : []),
        wire('w2', ['a2', 'y'], ['t2', 'a']),
        wire('w3', ['e1', 'y'], ['t1', 'en']),
        wire('w4', ['e2', 'y'], ['t2', 'en']),
        wire('w5', ['t1', 'y'], ['y', 'a']),
        wire('w6', ['t2', 'y'], ['y', 'a']),
      ],
    });
    const compiled = compile(b, lib());
    const sim = new Simulator(compiled, idealDelay);
    sim.powerOn();
    const yNet = compiled.drivers.findIndex((d) => d.length === 2);
    return { sim, yNet, settle: () => sim.settle() };
  }

  it('reports a net only while two enabled drivers disagree', () => {
    const { sim, yNet, settle } = fightBoard();
    expect(sim.fightingNets()).toEqual([]);
    sim.setToggle('main/A1', true);
    sim.setToggle('main/E1', true);
    sim.setToggle('main/E2', true);
    settle();
    expect(sim.fightingNets()).toEqual([yNet]);
    sim.setToggle('main/A2', true);
    settle();
    expect(sim.fightingNets()).toEqual([]);
    sim.setToggle('main/A2', false);
    sim.setToggle('main/E1', false);
    settle();
    expect(sim.fightingNets()).toEqual([]);
  });

  it('does not count an X driver as a fight', () => {
    const { sim, settle } = fightBoard(false);
    sim.setToggle('main/E1', true);
    sim.setToggle('main/E2', true);
    sim.setToggle('main/A2', true);
    settle();
    expect(sim.fightingNets()).toEqual([]);
  });
});

describe('kernel: gateStep', () => {
  function chain(first: 'not' | 'hop') {
    return board({
      components: [
        comp('t', 'toggle', undefined, 'A'),
        first === 'hop' ? comp('h', 'buf', { delay: 'none' }) : comp('h', 'not'),
        comp('n', 'not'),
        comp('p', 'probe', undefined, 'Y'),
      ],
      wires: [
        wire('w1', ['t', 'y'], ['h', 'a']),
        wire('w2', ['h', 'y'], ['n', 'a']),
        wire('w3', ['n', 'y'], ['p', 'a']),
      ],
    });
  }
  const outNet = (compiled: ReturnType<typeof compile>, path: string) =>
    compiled.primitives[compiled.pathToPrimitive.get(path)!]!.outputs[0]!;
  const primOf = (compiled: ReturnType<typeof compile>, path: string) =>
    compiled.pathToPrimitive.get(path)!;
  function pressAll(sim: Simulator) {
    const reports = [];
    for (let i = 0; i < 50; i++) {
      const r = sim.gateStep();
      if (!r) break;
      reports.push(r);
    }
    return reports;
  }

  it('moves one gate delay per press in ideal timing, then reports settled', () => {
    const compiled = compile(chain('not'), lib());
    const sim = new Simulator(compiled, idealDelay);
    sim.powerOn();
    sim.setToggle('main/A', true);
    expect(sim.settled).toBe(false);
    const reports = pressAll(sim);
    const changed = reports.filter((r) => r.changedNets.length > 0);
    expect(changed.map((r) => r.changedNets)).toEqual([
      [outNet(compiled, 'main/A')],
      [outNet(compiled, 'main/h')],
      [outNet(compiled, 'main/n')],
    ]);
    const times = changed.map((r) => r.time);
    expect(times.slice(1).map((t, i) => t - times[i]!)).toEqual([1, 1]);
    expect(reports.at(-1)!.settled).toBe(true);
    expect(reports.at(-1)!.pendingPrimitives).toEqual([]);
    expect(sim.gateStep()).toBeNull();
  });

  it('lists the parts still pending between presses', () => {
    const compiled = compile(chain('not'), lib());
    const sim = new Simulator(compiled, idealDelay);
    sim.powerOn();
    sim.setToggle('main/A', true);
    let r = sim.gateStep()!;
    while (!r.changedNets.includes(outNet(compiled, 'main/h'))) r = sim.gateStep()!;
    expect(r.pendingPrimitives).toEqual([primOf(compiled, 'main/n')]);
    expect(sim.pendingPrimitives()).toEqual(r.pendingPrimitives);
    expect(r.settled).toBe(false);
  });

  it('takes a zero-delay wiring hop in the same press as the edge feeding it', () => {
    const compiled = compile(chain('hop'), lib());
    const sim = new Simulator(compiled, datasheetDelay('typ'));
    sim.powerOn();
    sim.setToggle('main/A', true);
    const reports = pressAll(sim).filter((r) => r.changedNets.length > 0);
    expect(reports[0]!.changedNets).toEqual(
      [outNet(compiled, 'main/A'), outNet(compiled, 'main/h')].sort((a, b) => a - b),
    );
    expect(reports[1]!.changedNets).toEqual([outNet(compiled, 'main/n')]);
    expect(reports[1]!.time).toBeGreaterThan(reports[0]!.time);
  });

  it('lands on the next clock edge from a settled paused clocked board', () => {
    const clocked = board({
      components: [
        comp('c', 'clock', { periodPs: 10_000 }, 'CLK'),
        comp('p', 'probe', undefined, 'Q'),
      ],
      wires: [wire('w1', ['c', 'y'], ['p', 'a'])],
    });
    const compiled = compile(clocked, lib());
    const clk = outNet(compiled, 'main/CLK');
    const sim = new Simulator(compiled, idealDelay);
    sim.powerOn();
    expect(sim.settled).toBe(true);
    expect(sim.pendingPrimitives()).toEqual([]);
    expect(sim.canStep).toBe(true);
    let r = sim.gateStep()!;
    for (let i = 0; i < 5 && !r.changedNets.includes(clk); i++) r = sim.gateStep()!;
    expect(r.changedNets).toEqual([clk]);
    // The half-period wake, then the unit delay to the output.
    expect(r.time).toBe(5_000 + IDEAL_DELAY_PS);
  });

  it('does not count a wake cancelled by stopping a run as pending', () => {
    const clocked = board({ components: [comp('c', 'clock', { periodPs: 10_000 }, 'CLK')] });
    const sim = new Simulator(compile(clocked, lib()), idealDelay);
    sim.powerOn();
    sim.start();
    sim.runUntil(2_500);
    expect(sim.pendingPrimitives()).toEqual([0]);
    sim.stop();
    expect(sim.pendingPrimitives()).toEqual([]);
    expect(sim.settled).toBe(true);
  });

  it('does not count a drive superseded before it landed', () => {
    const compiled = compile(chain('not'), lib());
    const sim = new Simulator(compiled, idealDelay);
    sim.powerOn();
    sim.setToggle('main/A', true);
    sim.setToggle('main/A', false);
    expect(sim.pendingPrimitives()).toEqual([primOf(compiled, 'main/A')]);
    const r = sim.gateStep()!;
    expect(r.changedNets).toEqual([]);
    expect(r.pendingPrimitives).toEqual([]);
    expect(r.settled).toBe(true);
  });

  it('moves one gate delay per press in datasheet timing, at the settled run times', () => {
    const compiled = compile(chain('not'), lib());
    const nets = ['main/A', 'main/h', 'main/n'].map((path) => outNet(compiled, path));
    const run = new Simulator(compiled, datasheetDelay('typ'));
    run.powerOn();
    const t0 = run.time;
    run.setToggle('main/A', true);
    run.settle();
    const expected = nets.map(
      (net) => run.traceRecords().find((r) => r.net === net && r.time > t0)!.time,
    );
    const sim = new Simulator(compiled, datasheetDelay('typ'));
    sim.powerOn();
    sim.setToggle('main/A', true);
    const presses = pressAll(sim).filter((r) => r.changedNets.length > 0);
    expect(presses.map((r) => r.changedNets)).toEqual(nets.map((net) => [net]));
    expect(presses.map((r) => r.time)).toEqual(expected);
    expect(expected[2]! - expected[1]!).toBeGreaterThanOrEqual(1_000);
  });

  it('returns null on a settled combinational board', () => {
    const sim = new Simulator(compile(chain('not'), lib()), idealDelay);
    sim.powerOn();
    expect(sim.settled).toBe(true);
    expect(sim.gateStep()).toBeNull();
  });

  it('stops a zero-delay loop at the event budget with an oscillation report', () => {
    // NAND of A and its own output, wired with no delay: A high makes it ring in zero time.
    const loop = board({
      components: [
        comp('t', 'toggle', undefined, 'A'),
        comp('h', 'nand', { delay: 'none' }),
        comp('p', 'probe', undefined, 'Y'),
      ],
      wires: [
        wire('w1', ['t', 'y'], ['h', 'a']),
        wire('w2', ['h', 'y'], ['h', 'b']),
        wire('w3', ['h', 'y'], ['p', 'a']),
      ],
    });
    const sim = new Simulator(compile(loop, lib()), datasheetDelay('typ'));
    expect(sim.powerOn().settled).toBe(true);
    sim.setToggle('main/A', true);
    let r = sim.gateStep(200)!;
    for (let i = 0; i < 5 && !r.oscillation; i++) r = sim.gateStep(200)!;
    expect(r.settled).toBe(false);
    expect(r.oscillation?.nets.length).toBeGreaterThan(0);
  });
});

describe('kernel: nextSlice', () => {
  const hopChain = () =>
    board({
      components: [
        comp('t', 'toggle', undefined, 'A'),
        comp('n', 'not'),
        comp('h', 'buf', { delay: 'none' }),
        comp('p', 'probe', undefined, 'Y'),
      ],
      wires: [
        wire('w1', ['t', 'y'], ['n', 'a']),
        wire('w2', ['n', 'y'], ['h', 'a']),
        wire('w3', ['h', 'y'], ['p', 'a']),
      ],
    });

  it('is null on a settled board', () => {
    const sim = new Simulator(compile(hopChain(), lib()), idealDelay);
    sim.powerOn();
    expect(sim.nextSlice()).toBeNull();
  });

  it('names the wake of a flipped input, then each primitive whose drive lands next', () => {
    const compiled = compile(hopChain(), lib());
    const prim = (path: string) => compiled.pathToPrimitive.get(path)!;
    const sim = new Simulator(compiled, idealDelay);
    sim.powerOn();
    sim.setToggle('main/A', true);
    expect(sim.nextSlice()).toEqual({ time: sim.time, primitives: [prim('main/A')], wakes: true });
    const seen: number[][] = [];
    for (let i = 0; i < 10; i++) {
      const next = sim.nextSlice();
      if (!next) break;
      if (!next.wakes) seen.push(next.primitives);
      sim.gateStep();
    }
    expect(seen).toEqual([[prim('main/A')], [prim('main/n')], [prim('main/h')]]);
  });

  it('leaves the queue as it was', () => {
    const sim = new Simulator(compile(hopChain(), lib()), idealDelay);
    sim.powerOn();
    sim.setToggle('main/A', true);
    const before = sim.pendingEvents;
    sim.nextSlice();
    expect(sim.pendingEvents).toBe(before);
  });
});

describe('kernel: logicSettled', () => {
  const clockedInverter = () =>
    board({
      components: [
        comp('c', 'clock', { periodPs: 1000 }, 'CLK'),
        comp('n', 'not'),
        comp('p', 'probe', undefined, 'Y'),
      ],
      wires: [wire('w1', ['c', 'y'], ['n', 'a']), wire('w2', ['n', 'y'], ['p', 'a'])],
    });

  it('waits out the drives a clock edge sets off, ignoring the clock wake itself', () => {
    const compiled = compile(clockedInverter(), lib());
    const clock = compiled.primitives[compiled.pathToPrimitive.get('main/CLK')!]!.outputs[0]!;
    const sim = new Simulator(compiled, idealDelay);
    sim.powerOn();
    sim.start();
    let level = toString(sim.netValue(clock), 1);
    while (toString(sim.netValue(clock), 1) === level) {
      level = toString(sim.netValue(clock), 1);
      sim.deltaStep();
    }
    expect(sim.logicSettled).toBe(false);
    while (!sim.logicSettled) sim.deltaStep();
    expect(toString(sim.netValueByPath('main/Y'), 1)).not.toBe(toString(sim.netValue(clock), 1));
    expect(sim.settled).toBe(false);
  });

  it('waits for the plain wake an input flip queues', () => {
    const b = board({
      components: [
        comp('t', 'toggle', undefined, 'A'),
        comp('n', 'not'),
        comp('p', 'probe', undefined, 'Y'),
      ],
      wires: [wire('w1', ['t', 'y'], ['n', 'a']), wire('w2', ['n', 'y'], ['p', 'a'])],
    });
    const sim = new Simulator(compile(b, lib()), idealDelay);
    sim.powerOn();
    sim.setToggle('main/A', true);
    expect(sim.logicSettled).toBe(false);
    sim.settle();
    expect(sim.logicSettled).toBe(true);
  });

  it('holds on a paused board with nothing queued', () => {
    const sim = new Simulator(compile(clockedInverter(), lib()), idealDelay);
    sim.powerOn();
    expect(sim.logicSettled).toBe(true);
  });
});

describe('kernel: a pull-up and pull-down fighting', () => {
  it('reads X while nothing drives the net, and the driver once one does', () => {
    const b = board({
      components: [
        comp('pu', 'pullup'),
        comp('pd', 'pulldown'),
        comp('p', 'probe', undefined, 'N'),
        comp('t', 'tristate'),
        comp('en', 'toggle', undefined, 'EN'),
        comp('d', 'toggle', undefined, 'D'),
      ],
      wires: [
        wire('w1', ['pu', 'p'], ['p', 'a']),
        wire('w2', ['pd', 'p'], ['p', 'a']),
        wire('w3', ['t', 'y'], ['p', 'a']),
        wire('w4', ['en', 'y'], ['t', 'en']),
        wire('w5', ['d', 'y'], ['t', 'a']),
      ],
    });
    const sim = new Simulator(compile(b, lib(), { resolveConflicts: true }), idealDelay);
    sim.powerOn();
    expect(toString(sim.netValueByPath('main/N'), 1)).toBe('X');
    sim.setToggle('main/D', true);
    sim.setToggle('main/EN', true);
    sim.settle();
    expect(toString(sim.netValueByPath('main/N'), 1)).toBe('1');
  });
});
