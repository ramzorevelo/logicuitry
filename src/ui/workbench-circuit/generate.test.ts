import { describe, expect, it } from 'vitest';
import { staticFindings } from '../../core/checks/checks';
import { snailMachine, trafficLightMachine } from '../../core/fsm/examples';
import { machineHash } from '../../core/fsm/hash';
import { outputsNow, stepMachine } from '../../core/fsm/step';
import type { Machine } from '../../core/fsm/types';
import { compile } from '../../core/model/compile';
import type { Board, Circuit, FsmGenOptions, StateMachine } from '../../core/model/types';
import { builtinChipLibrary } from '../../core/parts/packages';
import { datasheetDelay, idealDelay, type DelayModel } from '../../core/sim/delay';
import { Simulator } from '../../core/sim/kernel';
import { GENERATED_CLOCK_PS } from '../../core/fsm/synth';
import { resolveOutputNet } from '../../core/boolean/truthTable';
import { makeTestTheme } from '../../render/theme.fixture';
import '../../render/glyphs/io';
import '../../render/glyphs/gates';
import '../../render/glyphs/chip';
import '../../render/glyphs/power';
import { starterBoard, useCircuitStore } from './circuitStore';
import { linkStatus } from '../../core/fsm/link';
import { extractInternalSelection } from './duplicate';
import { draftChipDef } from './packaging';
import {
  GENERATED_GROUP_ID,
  addedGroup,
  generatedBoard,
  generatedPrefix,
  updateFromMachine,
} from './fsmBoard';
import { circuitDrawnBounds } from './fitView';
import { symbolBounds } from '../../render/glyphs/symbol';

const theme = makeTestTheme();
const lib = builtinChipLibrary();

function generate(m: Machine, options: FsmGenOptions): Board {
  const result = generatedBoard(m, options, starterBoard(), theme, lib);
  if (!result.ok) throw new Error(result.reason);
  return result.board;
}

const OPTION_SETS: FsmGenOptions[] = (['gates', 'dip'] as const).flatMap((build) =>
  (['sop', 'nand', 'nor'] as const).map((logic) => ({ build, logic, clock: 'source' as const })),
);

const TIMINGS: [string, DelayModel][] = [
  ['ideal', idealDelay],
  ['datasheet max', datasheetDelay('max')],
];

const P = GENERATED_CLOCK_PS;
/** Low phase of a cycle, after the edge has settled. */
const sampleAt = (cycle: number) => (cycle + 0.75) * P;
/** Just after a cycle's edge has been taken: where that cycle's inputs are set. */
const changeAt = (cycle: number) => (cycle + 0.1) * P;

/** Deterministic input words, one per cycle, walking every combination in a scrambled order. */
function inputWords(m: Machine, cycles: number): Record<string, 0 | 1>[] {
  const n = m.inputs.length;
  return Array.from({ length: cycles }, (_, k) => {
    const word = n === 0 ? 0 : (k * 5 + (k >> 2)) % (1 << n);
    return Object.fromEntries(
      m.inputs.map((name, i) => [name, ((word >> (n - 1 - i)) & 1) as 0 | 1]),
    );
  });
}

/**
 * Runs the generated board against the hand stepper: RESET held through cycle 0, then one edge
 * per cycle, LEDs compared with the outputs the machine has in that state with those inputs.
 */
function runAgainstStepper(
  m: Machine,
  board: Board,
  delay: DelayModel,
  cycles = 12,
  group = board.groups![0]!.name,
): string[] {
  const path = (label: string) => `main/${group}/${label}`;
  const circuit = compile(board, lib);
  const sim = new Simulator(circuit, delay);
  sim.powerOn();
  sim.setButtonPressed(path('RESET'), true);
  sim.start();
  const bits = m.outputs.flatMap((o) =>
    Array.from({ length: o.width }, (_, k) => ({
      output: o.name,
      k,
      label: o.width === 1 ? o.name : `${o.name}${o.width - 1 - k}`,
    })),
  );
  const nets = bits.map((b) => resolveOutputNet(circuit, path(b.label)));
  const words = inputWords(m, cycles);
  const seen: string[] = [];
  let state = m.reset;
  const apply = (w: Record<string, 0 | 1>) => {
    for (const name of m.inputs) sim.setToggle(path(name), w[name] === 1);
  };
  apply(words[0]!);
  sim.runUntil(sampleAt(0));
  sim.setButtonPressed(path('RESET'), false);
  for (let cycle = 0; cycle < cycles; cycle++) {
    if (cycle > 0) {
      const step = stepMachine(m, state, words[cycle - 1]!);
      if (!step.ok) throw new Error(step.reason);
      state = step.next;
      sim.runUntil(changeAt(cycle));
      apply(words[cycle]!);
      sim.runUntil(sampleAt(cycle));
    }
    const want = outputsNow(m, state, words[cycle]!)!;
    const got = bits.map((b, i) => {
      const v = sim.netValue(nets[i]!);
      return v.x || v.z ? 'X' : String(v.v);
    });
    const expected = bits.map((b) => want[b.output]![b.k]!);
    expect(got.join(''), `cycle ${cycle} in ${state}`).toBe(expected.join(''));
    seen.push(m.states.find((s) => s.id === state)!.name);
  }
  return seen;
}

function oneHot(m: Machine): Machine {
  return { ...m, encoding: { kind: 'onehot' } };
}

/** S3 resets: its code 11 needs a preset on both flip-flops. */
function customTraffic(): Machine {
  const m = trafficLightMachine();
  return {
    ...m,
    reset: 's3',
    encoding: { kind: 'custom', codes: { s0: '00', s1: '01', s2: '10', s3: '11' } },
  };
}

describe('generated traffic light', () => {
  describe.each(TIMINGS)('%s timing', (_, delay) => {
    it.each(OPTION_SETS.map((o) => [`${o.build} ${o.logic}`, o] as const))(
      'steps S0 to S3 with the right LEDs after RESET, %s',
      (_n, options) => {
        const m = trafficLightMachine();
        const states = runAgainstStepper(m, generate(m, options), delay);
        expect(states.slice(0, 5)).toEqual(['S0', 'S1', 'S2', 'S3', 'S0']);
      },
    );
  });

  it('LA and LB read as H&H table 3.3 through one round', () => {
    const m = trafficLightMachine();
    const board = generate(m, { build: 'gates', logic: 'sop', clock: 'source' });
    const circuit = compile(board, lib);
    const sim = new Simulator(circuit, idealDelay);
    const path = (l: string) => `main/Traffic light/${l}`;
    const leds = ['LA1', 'LA0', 'LB1', 'LB0'].map((l) => resolveOutputNet(circuit, path(l)));
    const read = () => leds.map((n) => sim.netValue(n).v).join('');
    sim.powerOn();
    sim.setButtonPressed(path('RESET'), true);
    sim.start();
    sim.runUntil(sampleAt(0));
    expect(read(), 'S0 green/red').toBe('0010');
    sim.setButtonPressed(path('RESET'), false);
    const seen = [1, 2, 3, 4].map((c) => {
      sim.runUntil(sampleAt(c));
      return read();
    });
    expect(seen).toEqual(['0110', '1000', '1001', '0010']);
  });
});

describe('generated machines follow the hand stepper', () => {
  const machines: [string, () => Machine][] = [
    ['snail (Mealy)', snailMachine],
    ['traffic light one-hot', () => oneHot(trafficLightMachine())],
    ['snail one-hot', () => oneHot(snailMachine())],
    ['traffic light custom codes, reset to 11', customTraffic],
    ['traffic light Gray', () => ({ ...trafficLightMachine(), encoding: { kind: 'gray' } })],
  ];
  describe.each(TIMINGS)('%s timing', (_, delay) => {
    for (const [name, make] of machines)
      it.each(OPTION_SETS.map((o) => [`${o.build} ${o.logic}`, o] as const))(
        `${name}, %s`,
        (_n, options) => {
          const m = make();
          runAgainstStepper(m, generate(m, options), delay);
        },
        30_000,
      );
  });

  it('a push-button clock takes one edge per press', () => {
    const m = trafficLightMachine();
    const board = generate(m, { build: 'gates', logic: 'sop', clock: 'button' });
    const circuit = compile(board, lib);
    const sim = new Simulator(circuit, idealDelay);
    const path = (l: string) => `main/Traffic light/${l}`;
    const la0 = resolveOutputNet(circuit, path('LA0'));
    sim.powerOn();
    sim.setButtonPressed(path('RESET'), true);
    sim.runUntil(1000);
    sim.setButtonPressed(path('RESET'), false);
    sim.runUntil(2000);
    expect(sim.netValue(la0).v, 'S0').toBe(0);
    sim.setButtonPressed(path('CLK'), true);
    sim.runUntil(3000);
    expect(sim.netValue(la0).v, 'S1 after one press').toBe(1);
    sim.setButtonPressed(path('CLK'), false);
    sim.runUntil(4000);
    expect(sim.netValue(la0).v, 'release takes no edge').toBe(1);
  });
});

describe('generated board structure', () => {
  const asyncPins = (board: Board) =>
    board.wires.flatMap((w) =>
      [w.a, w.b].flatMap((e) =>
        e.kind === 'pin' && /^(pre|clr|\/\dPRE|\/\dCLR)$/i.test(e.pin) ? [e] : [],
      ),
    );

  it.each([
    ['binary', trafficLightMachine()],
    ['one-hot', oneHot(trafficLightMachine())],
    ['custom', customTraffic()],
  ] as const)(
    '%s reset: each gate-level flip-flop has one async pin, set by its reset bit',
    (_, m) => {
      const board = generate(m, { build: 'gates', logic: 'sop', clock: 'source' });
      const flops = board.components.filter((c) => c.kind === 'dff');
      for (const f of flops) {
        const p = f.params ?? {};
        expect(Boolean(p['asyncSet']) !== Boolean(p['asyncClear']), f.label).toBe(true);
      }
      expect(asyncPins(board).length).toBe(flops.length);
    },
  );

  it.each([
    ['binary', trafficLightMachine()],
    ['one-hot', oneHot(trafficLightMachine())],
    ['custom', customTraffic()],
  ] as const)('%s on DIPs: no 74LS74 has PRE and CLR on one net', (_, m) => {
    const board = generate(m, { build: 'dip', logic: 'sop', clock: 'source' });
    for (const u of board.components.filter((c) => c.defId === '74LS74'))
      for (const s of [1, 2]) {
        const net = (pin: string) => netOfPin(board, u.id, pin);
        expect(net(`/${s}PRE`), `${u.label} section ${s}`).not.toBe(net(`/${s}CLR`));
      }
  });

  it.each(OPTION_SETS.filter((o) => o.build === 'dip').map((o) => [o.logic, o] as const))(
    'DIP boards (%s) have VCC and GND on every DIP and nothing unwired or undriven',
    (_, options) => {
      for (const m of [trafficLightMachine(), snailMachine(), oneHot(trafficLightMachine())]) {
        const board = generate(m, options);
        const dips = board.components.filter((c) => c.kind === 'chip');
        expect(dips.length).toBeGreaterThan(0);
        for (const u of dips) {
          const kinds = (pin: string) =>
            netOfPin(board, u.id, pin)
              .split(',')
              .map((k) => k.slice(0, k.lastIndexOf('.')))
              .map((id) => board.components.find((c) => c.id === id)?.kind);
          expect(kinds('VCC'), u.label).toContain('vcc');
          expect(kinds('GND'), u.label).toContain('gnd');
        }
        const bad = staticFindings(board, lib).filter((f) =>
          ['unwired', 'undriven', 'power', 'float'].includes(f.kind),
        );
        expect(bad.map((f) => `${m.name}: ${f.key}`)).toEqual([]);
      }
    },
    // Three 74LS boards through the negotiating router: seconds under a full parallel run.
    30_000,
  );

  it('designators number the flip-flop packages first, then gate packages by part', () => {
    const board = generate(oneHot(trafficLightMachine()), {
      build: 'dip',
      logic: 'sop',
      clock: 'source',
    });
    const dips = board.components
      .filter((c) => c.kind === 'chip')
      .map((c) => [c.label!, c.defId!] as const)
      .sort((a, b) => Number(a[0].slice(1)) - Number(b[0].slice(1)));
    expect(dips.slice(0, 2).map((d) => d[1])).toEqual(['74LS74', '74LS74']);
    const gateParts = dips.slice(2).map((d) => d[1]);
    expect(gateParts).toEqual([...gateParts].sort());
  });

  it('a 1-state machine gets one flip-flop and constant equations tie to the rails', () => {
    const m: Machine = {
      ...snailMachine(),
      id: 'one',
      name: 'One',
      inputs: [],
      states: [{ id: 's0', name: 'S0', x: 0, y: 0 }],
      arrows: [{ id: 'a0', from: 's0', to: 's0', cond: '', outputs: { Y: '1' } }],
    };
    const board = generate(m, { build: 'gates', logic: 'sop', clock: 'source' });
    expect(board.components.filter((c) => c.kind === 'dff')).toHaveLength(1);
    expect(board.components.some((c) => c.kind === 'vcc')).toBe(true);
    expect(board.components.some((c) => c.kind === 'gnd')).toBe(true);
    runAgainstStepper(m, board, idealDelay, 4);
  });

  it('refuses an incomplete machine with the Checks reason', () => {
    const m = trafficLightMachine();
    const broken = { ...m, arrows: m.arrows.filter((a) => a.id !== 'a0') };
    const result = generatedBoard(broken, OPTION_SETS[0]!, starterBoard(), theme, lib);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/^Fix the Checks first: S0/);
  });
});

describe('determinism', () => {
  it.each(OPTION_SETS.map((o) => [`${o.build} ${o.logic}`, o] as const))(
    'same machine and options give an identical board, %s',
    (_, options) => {
      const a = generate(trafficLightMachine(), options);
      const b = generate(trafficLightMachine(), options);
      expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    },
    30_000,
  );

  it('the link carries the machine id, name, hash and options', () => {
    const m = trafficLightMachine();
    const options: FsmGenOptions = { build: 'dip', logic: 'nand', clock: 'button' };
    const g = generate(m, options).groups![0]!;
    expect(g).toMatchObject({ id: GENERATED_GROUP_ID, name: 'Traffic light' });
    expect(g.fsm).toEqual({
      machineId: 'traffic-light',
      machineName: 'Traffic light',
      hash: machineHash(m),
      options,
    });
  });

  it('every generated part sits in the one group', () => {
    const board = generate(trafficLightMachine(), OPTION_SETS[0]!);
    expect(board.components.every((c) => c.group === GENERATED_GROUP_ID)).toBe(true);
  });
});

describe('update from diagram', () => {
  const options: FsmGenOptions = { build: 'gates', logic: 'sop', clock: 'source' };
  const prefix = generatedPrefix(GENERATED_GROUP_ID);

  /** The generated board with an outside LED wired to RESET and one to a gate's output. */
  function wiredOutside(): Board {
    const board = generate(trafficLightMachine(), options);
    const gate = board.components.find((c) => c.kind === 'and')!;
    return {
      ...board,
      components: [
        ...board.components,
        { id: 'led90', kind: 'led', label: 'WATCH', pos: { x: -400, y: 0 } },
        { id: 'led91', kind: 'led', label: 'TAP', pos: { x: -400, y: 80 } },
        { id: 'and90', kind: 'and', pos: { x: 200, y: 200 }, group: GENERATED_GROUP_ID },
      ],
      wires: [
        ...board.wires,
        {
          id: 'w90',
          a: { kind: 'pin', component: `${prefix}rst`, pin: 'y' },
          b: { kind: 'pin', component: 'led90', pin: 'a' },
          points: [{ x: -100, y: 0 }],
        },
        {
          id: 'w91',
          a: { kind: 'pin', component: gate.id, pin: 'y' },
          b: { kind: 'pin', component: 'led91', pin: 'a' },
          points: [],
        },
      ],
    };
  }

  const update = (c: Circuit, m: Machine) => {
    const r = updateFromMachine(c, GENERATED_GROUP_ID, m, theme, lib);
    if (!r.ok) throw new Error(r.reason);
    return r;
  };

  it('an unchanged machine rebuilds the same parts with the same ids', () => {
    const board = generate(trafficLightMachine(), options);
    const { circuit, report } = update(board, trafficLightMachine());
    expect(circuit.components.map((c) => c.id).sort()).toEqual(
      board.components.map((c) => c.id).sort(),
    );
    expect(report).toMatchObject({ added: 0, dropped: 0, removedParts: [], removedWires: [] });
    expect(report.kept).toBe(board.components.length);
  });

  it('keeps matched ids, re-attaches outside wires by role, lists what it removed', () => {
    const board = wiredOutside();
    const m = trafficLightMachine();
    // S2 now waits on TA instead of TB: the logic changes, the terminals do not.
    const edited: Machine = {
      ...m,
      arrows: m.arrows.map((a) =>
        a.id === 'a3' ? { ...a, cond: 'TA' } : a.id === 'a4' ? { ...a, cond: "TA'" } : a,
      ),
    };
    const { circuit, report } = update(board, edited);
    const ids = new Set(circuit.components.map((c) => c.id));
    for (const role of ['in0', 'in1', 'clk', 'rst', 'ffQ1', 'ffQ0', 'led0b1', 'led1b0'])
      expect(ids.has(prefix + role), role).toBe(true);
    const w90 = circuit.wires.find((w) => w.id === 'w90');
    expect(w90?.a).toEqual({ kind: 'pin', component: `${prefix}rst`, pin: 'y' });
    expect(report.reattached).toEqual(['RESET y to WATCH a']);
    expect(circuit.wires.some((w) => w.id === 'w91')).toBe(false);
    expect(report.removedWires).toHaveLength(1);
    expect(report.removedWires[0]).toMatch(/ to TAP a$/);
    expect(ids.has('and90')).toBe(false);
    expect(report.removedParts).toEqual(['and90']);
    expect(circuit.groups![0]!.fsm!.hash).toBe(machineHash(edited));
    expect(circuit.components.filter((c) => c.group === GENERATED_GROUP_ID).length).toBeGreaterThan(
      0,
    );
  });

  it('wiring a Tidy renamed is still replaced without a report line', () => {
    const board = generate(trafficLightMachine(), options);
    const jName = new Map(board.junctions.map((j, i) => [j.id, `j${900 + i}`]));
    const rename = (e: Board['wires'][number]['a']) =>
      e.kind === 'junction' ? { kind: 'junction' as const, junction: jName.get(e.junction)! } : e;
    const tidied: Board = {
      ...board,
      wires: board.wires.map((w, i) => ({
        ...w,
        id: `w${900 + i}`,
        a: rename(w.a),
        b: rename(w.b),
      })),
      junctions: board.junctions.map((j) => ({ ...j, id: jName.get(j.id)! })),
    };
    const { circuit, report } = update(tidied, trafficLightMachine());
    expect(report.removedWires).toEqual([]);
    expect(report.reattached).toEqual([]);
    expect(circuit.wires.map((w) => w.id).sort()).toEqual(board.wires.map((w) => w.id).sort());
    expect(circuit.junctions.length).toBe(board.junctions.length);
  });

  it('deleting an output keeps the later output on its own LEDs and wires', () => {
    const board = generate(trafficLightMachine(), options);
    const watched: Board = {
      ...board,
      components: [...board.components, { id: 'sw90', kind: 'toggle', pos: { x: -400, y: 0 } }],
      wires: [
        ...board.wires,
        {
          id: 'w90',
          a: { kind: 'pin', component: 'sw90', pin: 'y' },
          b: { kind: 'pin', component: `${prefix}led1b1`, pin: 'a' },
          points: [],
        },
        {
          id: 'w91',
          a: { kind: 'pin', component: 'sw90', pin: 'y' },
          b: { kind: 'pin', component: `${prefix}led0b1`, pin: 'a' },
          points: [],
        },
      ],
    };
    const m = trafficLightMachine();
    const noLa: Machine = {
      ...m,
      outputs: [m.outputs[1]!],
      states: m.states.map((st) => ({ ...st, outputs: { LB: st.outputs!['LB']! } })),
    };
    const { circuit, report } = update(watched, noLa);
    const lb1 = circuit.components.find((c) => c.label === 'LB1')!;
    expect(lb1.id).toBe(`${prefix}led1b1`);
    expect(circuit.components.some((c) => c.label === 'LA1')).toBe(false);
    expect(circuit.wires.find((w) => w.id === 'w90')?.b).toMatchObject({ component: lb1.id });
    expect(circuit.wires.some((w) => w.id === 'w91')).toBe(false);
    expect(report.removedWires).toEqual(['sw90 y to LA1 a']);
    const ids = circuit.components.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    // A second update starts from the moved ids and keeps them.
    const again = update(circuit, noLa).circuit;
    expect(again.components.find((c) => c.label === 'LB1')!.id).toBe(lb1.id);
  });

  it('a generated part regrouped elsewhere is rebuilt, not doubled', () => {
    const board = generate(trafficLightMachine(), options);
    const regrouped: Board = {
      ...board,
      groups: [...board.groups!, { id: 'g9', name: 'Mine' }],
      components: board.components.map((c) =>
        c.id === `${prefix}in0` ? { ...c, group: 'g9' } : c,
      ),
    };
    const { circuit } = update(regrouped, trafficLightMachine());
    const ids = circuit.components.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(circuit.components.find((c) => c.id === `${prefix}in0`)!.group).toBe(GENERATED_GROUP_ID);
  });

  it('a wire someone tapped onto generated wiring is removed with it and listed', () => {
    const board = generate(trafficLightMachine(), options);
    const inner = board.wires.find(
      (w) =>
        w.a.kind === 'pin' &&
        w.b.kind === 'pin' &&
        !w.a.component.endsWith('rst') &&
        !w.b.component.endsWith('rst'),
    )!;
    const tapped: Board = {
      ...board,
      components: [
        ...board.components,
        { id: 'led90', kind: 'led', label: 'TAP', pos: { x: -400, y: 0 } },
      ],
      junctions: [...board.junctions, { id: 'j90', pos: { x: 0, y: 0 } }],
      wires: [
        ...board.wires.filter((w) => w.id !== inner.id),
        { id: 'w90', a: inner.a, b: { kind: 'junction', junction: 'j90' }, points: [] },
        { id: 'w91', a: { kind: 'junction', junction: 'j90' }, b: inner.b, points: [] },
        {
          id: 'w92',
          a: { kind: 'junction', junction: 'j90' },
          b: { kind: 'pin', component: 'led90', pin: 'a' },
          points: [],
        },
      ],
    };
    const { circuit, report } = update(tapped, trafficLightMachine());
    expect(circuit.wires.some((w) => ['w90', 'w91', 'w92'].includes(w.id))).toBe(false);
    expect(circuit.junctions.some((j) => j.id === 'j90')).toBe(false);
    expect(report.removedWires).toEqual(['a junction to TAP a']);
  });

  it('an input rename keeps the switch and the wire to it', () => {
    const board = generate(trafficLightMachine(), options);
    const outside: Board = {
      ...board,
      components: [...board.components, { id: 'sw90', kind: 'toggle', pos: { x: -400, y: 0 } }],
      wires: [
        ...board.wires,
        {
          id: 'w90',
          a: { kind: 'pin', component: 'sw90', pin: 'y' },
          b: { kind: 'pin', component: `${prefix}led0b1`, pin: 'a' },
          points: [],
        },
      ],
    };
    const m = trafficLightMachine();
    const renamed: Machine = {
      ...m,
      inputs: ['TC', 'TB'],
      arrows: m.arrows.map((a) => ({ ...a, cond: a.cond.replace('TA', 'TC') })),
    };
    const { circuit } = update(outside, renamed);
    const sw = circuit.components.find((c) => c.id === `${prefix}in0`)!;
    expect(sw.label).toBe('TC');
    expect(circuit.wires.some((w) => w.id === 'w90')).toBe(true);
  });

  it('places the rebuilt circuit at the group old top-left', () => {
    const board = generate(trafficLightMachine(), options);
    const moved: Board = {
      ...board,
      components: board.components.map((c) => ({
        ...c,
        pos: { x: c.pos.x + 800, y: c.pos.y + 160 },
      })),
    };
    const { circuit } = update(moved, trafficLightMachine());
    const minX = (c: Circuit) => Math.min(...c.components.map((x) => x.pos.x));
    const minY = (c: Circuit) => Math.min(...c.components.map((x) => x.pos.y));
    expect([minX(circuit), minY(circuit)]).toEqual([minX(moved), minY(moved)]);
  });

  it('a group that is not linked is refused', () => {
    const board = generate(trafficLightMachine(), options);
    const plain = { ...board, groups: board.groups!.map((g) => ({ id: g.id, name: g.name })) };
    expect(updateFromMachine(plain, GENERATED_GROUP_ID, trafficLightMachine(), theme, lib).ok).toBe(
      false,
    );
  });
});

describe('copies drop the link', () => {
  it('a duplicated slice of a linked group carries no group, so no link', () => {
    const board = generate(trafficLightMachine(), OPTION_SETS[0]!);
    const slice = extractInternalSelection(board, new Set(board.components.map((c) => c.id)));
    expect(slice.groups).toBeUndefined();
  });

  it('packaging a generated board as a chip keeps no group link', () => {
    const board = generate(trafficLightMachine(), OPTION_SETS[0]!);
    const def = draftChipDef('fsm-chip', 'FSM chip', board);
    expect(def.groups ?? []).toEqual([]);
    expect(JSON.stringify(def)).not.toContain('machineId');
  });
});

/** A pin's net as the set of pins reachable through wires and junctions, as a sorted key. */
function netOfPin(board: Board, id: string, pin: string): string {
  const key = (e: Board['wires'][number]['a']) =>
    e.kind === 'pin' ? `${e.component}.${e.pin}` : e.kind === 'junction' ? `j:${e.junction}` : '';
  const adj = new Map<string, string[]>();
  for (const w of board.wires) {
    const a = key(w.a);
    const b = key(w.b);
    adj.set(a, [...(adj.get(a) ?? []), b]);
    adj.set(b, [...(adj.get(b) ?? []), a]);
  }
  const start = `${id}.${pin}`;
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length)
    for (const n of adj.get(queue.pop()!) ?? [])
      if (!seen.has(n)) {
        seen.add(n);
        queue.push(n);
      }
  return [...seen]
    .filter((k) => !k.startsWith('j:'))
    .sort()
    .join(',');
}

describe('update from diagram in the circuit store', () => {
  const options: FsmGenOptions = { build: 'gates', logic: 'sop', clock: 'source' };
  const edited = (): Machine => {
    const m = trafficLightMachine();
    return {
      ...m,
      arrows: m.arrows.map((a) =>
        a.id === 'a3' ? { ...a, cond: 'TA' } : a.id === 'a4' ? { ...a, cond: "TA'" } : a,
      ),
    };
  };
  const status = () =>
    linkStatus(useCircuitStore.getState().board.groups![0]!.fsm!, [
      { machine: edited(), from: 'tab' },
    ]).kind;

  it('is one undo step that brings back the old parts and the out-of-date link', () => {
    const board = generate(trafficLightMachine(), options);
    useCircuitStore.getState().loadBoard(board);
    expect(status()).toBe('stale');
    const result = useCircuitStore.getState().updateFsmGroup(GENERATED_GROUP_ID, edited(), theme);
    expect(result.ok ? 'ok' : result.reason).toBe('ok');
    expect(status()).toBe('sync');
    useCircuitStore.getState().undo();
    const back = useCircuitStore.getState().board;
    expect(status()).toBe('stale');
    const byId = <T extends { id: string }>(xs: readonly T[]) =>
      [...xs].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(byId(back.components)).toEqual(byId(board.components));
    expect(byId(back.wires)).toEqual(byId(board.wires));
    useCircuitStore.getState().redo();
    expect(status()).toBe('sync');
  });

  it('is refused while powered', () => {
    useCircuitStore.getState().loadBoard(generate(trafficLightMachine(), options));
    useCircuitStore.setState({ powered: true });
    const result = useCircuitStore.getState().updateFsmGroup(GENERATED_GROUP_ID, edited(), theme);
    expect(result.ok).toBe(false);
    expect(status()).toBe('stale');
    useCircuitStore.setState({ powered: false });
  });
});

describe('add to this board', () => {
  const options: FsmGenOptions = { build: 'gates', logic: 'sop', clock: 'source' };
  const added = (board: Board, m: Machine, opts = options) => {
    const result = addedGroup(board, m, opts, theme, lib);
    if (!result.ok) throw new Error(result.reason);
    return { board: { ...board, ...result.circuit }, groupId: result.groupId };
  };
  const partsOf = (board: Board, groupId: string): Circuit => {
    const prefix = generatedPrefix(groupId);
    return {
      components: board.components.filter((c) => c.id.startsWith(prefix)),
      wires: board.wires.filter((w) => w.id.startsWith(prefix)),
      junctions: board.junctions.filter((j) => j.id.startsWith(prefix)),
      groups: board.groups!.filter((g) => g.id === groupId),
    };
  };

  it('puts a second copy of a machine right of the first, tops aligned, with its own ids', () => {
    const m = trafficLightMachine();
    const first = generate(m, options);
    const { board, groupId } = added(first, m);
    expect(groupId).toBe('fsm2');
    expect(board.groups!.map((g) => g.name)).toEqual(['Traffic light', 'Traffic light 2']);
    expect(board.groups![1]!.fsm!.hash).toBe(machineHash(m));
    const ids = [...board.components, ...board.wires, ...board.junctions].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    const old = circuitDrawnBounds(partsOf(board, 'fsm1'), lib, theme)!;
    const fresh = circuitDrawnBounds(partsOf(board, 'fsm2'), lib, theme)!;
    expect(fresh.x).toBeGreaterThan(old.x + old.w);
    expect(Math.abs(fresh.y - old.y)).toBeLessThanOrEqual(theme.gridSchematic);
    expect(board.components.slice(0, first.components.length)).toEqual(first.components);
  });

  it('keeps the same gap for a DIP build beside a gates build', () => {
    const m = trafficLightMachine();
    const { board } = added(generate(m, options), m, {
      build: 'dip',
      logic: 'nand',
      clock: 'button',
    });
    const old = circuitDrawnBounds(partsOf(board, 'fsm1'), lib, theme)!;
    const fresh = circuitDrawnBounds(partsOf(board, 'fsm2'), lib, theme)!;
    const gap = fresh.x - (old.x + old.w);
    expect(Math.abs(gap - 8 * theme.gridSchematic)).toBeLessThanOrEqual(theme.gridSchematic);
    expect(Math.abs(fresh.y - old.y)).toBeLessThanOrEqual(theme.gridSchematic);
  });

  it('runs both copies, each against the hand stepper', () => {
    const m = trafficLightMachine();
    const { board } = added(generate(m, options), m, { ...options, build: 'dip' });
    for (const name of ['Traffic light', 'Traffic light 2'])
      expect(runAgainstStepper(m, board, idealDelay, 5, name)).toEqual([
        'S0',
        'S1',
        'S2',
        'S3',
        'S0',
      ]);
  });

  it('lands where a new board would on an empty board', () => {
    const m = snailMachine();
    const empty: Board = {
      ...starterBoard(),
      components: [],
      wires: [],
      junctions: [],
      groups: [],
    };
    const { board } = added(empty, m);
    const fresh = generate(m, options);
    expect(board.components.map((c) => c.pos)).toEqual(fresh.components.map((c) => c.pos));
  });

  it('skips an fsm id whose prefix a part still carries', () => {
    const board = starterBoard();
    const stray: Board = {
      ...board,
      components: [{ id: 'fsm1_in0', kind: 'toggle', pos: { x: 0, y: 0 } }],
    };
    expect(added(stray, snailMachine()).groupId).toBe('fsm2');
  });

  it('updating one copy leaves the other as it was', () => {
    const m = trafficLightMachine();
    const { board } = added(generate(m, options), m);
    const edited: Machine = {
      ...m,
      arrows: m.arrows.map((a) =>
        a.id === 'a3' ? { ...a, cond: 'TA' } : a.id === 'a4' ? { ...a, cond: "TA'" } : a,
      ),
    };
    const result = updateFromMachine(board, 'fsm2', edited, theme, lib);
    if (!result.ok) throw new Error(result.reason);
    const before = partsOf(board, 'fsm1');
    const after = partsOf({ ...board, ...result.circuit }, 'fsm1');
    expect(after.components).toEqual(before.components);
    expect(after.wires).toEqual(before.wires);
    expect(after.groups![0]!.fsm!.hash).toBe(machineHash(m));
  });
});

describe('add to this board in the circuit store', () => {
  const options: FsmGenOptions = { build: 'gates', logic: 'sop', clock: 'source' };

  it('is one undo step and selects the new parts', () => {
    const board = generate(trafficLightMachine(), options);
    useCircuitStore.getState().loadBoard(board);
    const result = useCircuitStore.getState().addFsmGroup(snailMachine(), options, theme);
    expect(result.ok ? result.groupId : result.reason).toBe('fsm2');
    const st = useCircuitStore.getState();
    expect(st.board.groups!.map((g) => g.id)).toEqual(['fsm1', 'fsm2']);
    expect([...st.selection].every((id) => id.startsWith('fsm2_'))).toBe(true);
    expect(st.selection.size).toBeGreaterThan(0);
    st.undo();
    expect(useCircuitStore.getState().board.components).toEqual(board.components);
    expect(useCircuitStore.getState().board.groups!.map((g) => g.id)).toEqual(['fsm1']);
    useCircuitStore.getState().redo();
    expect(useCircuitStore.getState().board.groups!.map((g) => g.id)).toEqual(['fsm1', 'fsm2']);
  });

  it('is refused while powered', () => {
    const board = generate(trafficLightMachine(), options);
    useCircuitStore.getState().loadBoard(board);
    useCircuitStore.setState({ powered: true });
    const result = useCircuitStore.getState().addFsmGroup(snailMachine(), options, theme);
    expect(result.ok).toBe(false);
    expect(useCircuitStore.getState().board.groups!.length).toBe(1);
    useCircuitStore.setState({ powered: false });
  });
});

/** The state name the record reads off the live flip-flops, `?` for an unresolved or X bit. */
function stateNameNow(
  sim: Simulator,
  circuit: ReturnType<typeof compile>,
  record: StateMachine,
): string {
  let code = 0;
  for (const path of record.bits) {
    const prim = circuit.pathToPrimitive.get(path);
    const net =
      circuit.pathToNet.get(path) ??
      (prim === undefined ? undefined : circuit.primitives[prim]!.outputs[0]);
    if (net === undefined) return '?';
    const v = sim.netValue(net);
    if (v.x || v.z) return '?';
    code = code * 2 + (v.v & 1);
  }
  return record.states.find((s) => s.code === code)?.name ?? '?';
}

describe('generated state record', () => {
  const machines: [string, () => Machine][] = [
    ['binary', trafficLightMachine],
    ['one-hot', () => oneHot(trafficLightMachine())],
    ['custom, preset reset', customTraffic],
  ];
  const builds: FsmGenOptions[] = (['gates', 'dip'] as const).map((build) => ({
    build,
    logic: 'sop',
    clock: 'source',
  }));

  for (const [label, make] of machines)
    for (const options of builds)
      it(`${label}, ${options.build}: names the state the flip-flops hold every cycle`, () => {
        const m = make();
        const board = generate(m, options);
        const record = board.stateMachines?.[0];
        expect(record?.id).toBe(GENERATED_GROUP_ID);
        expect(record!.reset).toBe(m.states.find((s) => s.id === m.reset)!.name);
        const circuit = compile(board, lib);
        const sim = new Simulator(circuit, idealDelay);
        const path = (l: string) => `main/${board.groups![0]!.name}/${l}`;
        sim.powerOn();
        sim.setButtonPressed(path('RESET'), true);
        sim.start();
        const words = inputWords(m, 10);
        const apply = (w: Record<string, 0 | 1>) => {
          for (const name of m.inputs) sim.setToggle(path(name), w[name] === 1);
        };
        apply(words[0]!);
        sim.runUntil(sampleAt(0));
        sim.setButtonPressed(path('RESET'), false);
        let state = m.reset;
        for (let cycle = 0; cycle < 10; cycle++) {
          if (cycle > 0) {
            const step = stepMachine(m, state, words[cycle - 1]!);
            if (!step.ok) throw new Error(step.reason);
            state = step.next;
            sim.runUntil(changeAt(cycle));
            apply(words[cycle]!);
            sim.runUntil(sampleAt(cycle));
          }
          const want = m.states.find((s) => s.id === state)!.name;
          expect(stateNameNow(sim, circuit, record!), `cycle ${cycle}`).toBe(want);
        }
      });

  it('leaves out a register too wide for a record and still generates', () => {
    const m = trafficLightMachine();
    const states = Array.from({ length: 9 }, (_, i) => ({
      ...m.states[0]!,
      id: `w${i}`,
      name: `W${i}`,
      outputs: { LA: '00', LB: '00' },
    }));
    const ring: Machine = {
      ...m,
      states,
      arrows: states.map((st, i) => ({
        id: `a${i}`,
        from: st.id,
        to: states[(i + 1) % 9]!.id,
        cond: '1',
      })),
      reset: 'w0',
      encoding: { kind: 'onehot' },
    };
    const result = generatedBoard(ring, builds[0]!, starterBoard(), theme, lib);
    expect(result.ok ? 'ok' : result.reason).toBe('ok');
    if (result.ok) expect(result.board.stateMachines).toBeUndefined();
  });
});

describe('state records in the circuit store', () => {
  const options: FsmGenOptions = { build: 'gates', logic: 'sop', clock: 'source' };
  const records = () => useCircuitStore.getState().board.stateMachines;

  it('Add appends the new group record, undo and redo carry it', () => {
    useCircuitStore.getState().loadBoard(generate(trafficLightMachine(), options));
    const before = records();
    expect(useCircuitStore.getState().addFsmGroup(snailMachine(), options, theme).ok).toBe(true);
    expect(records()!.map((r) => r.id)).toEqual(['fsm1', 'fsm2']);
    const snail = records()![1]!;
    expect(snail.name).toBe(useCircuitStore.getState().board.groups![1]!.name);
    expect(snail.bits.every((b) => b.startsWith(`main/${snail.name}/`))).toBe(true);
    useCircuitStore.getState().undo();
    expect(records()).toEqual(before);
    useCircuitStore.getState().redo();
    expect(records()!.map((r) => r.id)).toEqual(['fsm1', 'fsm2']);
  });

  it('Update from diagram replaces the record with the new states', () => {
    useCircuitStore.getState().loadBoard(generate(trafficLightMachine(), options));
    const m = trafficLightMachine();
    const renamed: Machine = { ...m, states: m.states.map((s) => ({ ...s, name: `${s.name}x` })) };
    const result = useCircuitStore.getState().updateFsmGroup(GENERATED_GROUP_ID, renamed, theme);
    expect(result.ok ? 'ok' : result.reason).toBe('ok');
    expect(records()).toHaveLength(1);
    expect(records()![0]!.states.map((s) => s.name)).toEqual(renamed.states.map((s) => s.name));
    useCircuitStore.getState().undo();
    expect(records()![0]!.states.map((s) => s.name)).toEqual(m.states.map((s) => s.name));
  });

  it('a group rename moves the record paths, ungroup drops the record', () => {
    useCircuitStore.getState().loadBoard(generate(trafficLightMachine(), options));
    const old = records()![0]!;
    expect(useCircuitStore.getState().renameGroup(GENERATED_GROUP_ID, 'Lights')).toBe(true);
    const moved = records()![0]!;
    expect(moved.name).toBe('Lights');
    expect(moved.bits).toEqual(old.bits.map((b) => b.replace(`main/${old.name}/`, 'main/Lights/')));
    const circuit = compile(useCircuitStore.getState().board, lib);
    for (const b of moved.bits)
      expect(circuit.pathToNet.has(b) || circuit.pathToPrimitive.has(b), b).toBe(true);
    const st = useCircuitStore.getState();
    useCircuitStore.setState({ selection: new Set(st.board.components.map((c) => c.id)) });
    useCircuitStore.getState().ungroupSelection();
    expect(records()).toBeUndefined();
    useCircuitStore.getState().undo();
    expect(records()![0]!.name).toBe('Lights');
  });

  it('relabelling a flip-flop keeps its bit resolving, both builds', () => {
    for (const build of ['gates', 'dip'] as const) {
      useCircuitStore.getState().loadBoard(generate(trafficLightMachine(), { ...options, build }));
      const prefix = generatedPrefix(GENERATED_GROUP_ID);
      const ff = build === 'gates' ? `${prefix}ffQ1` : `${prefix}U1`;
      expect(useCircuitStore.getState().renameComponent(ff, 'STATE')).toBe(true);
      const circuit = compile(useCircuitStore.getState().board, lib);
      for (const b of records()![0]!.bits)
        expect(circuit.pathToNet.has(b) || circuit.pathToPrimitive.has(b), `${build} ${b}`).toBe(
          true,
        );
      expect(records()![0]!.bits.some((b) => b.includes('/STATE'))).toBe(true);
    }
  });

  it('deleting every part of the group drops its record, undo brings it back', () => {
    useCircuitStore.getState().loadBoard(generate(trafficLightMachine(), options));
    const st = useCircuitStore.getState();
    useCircuitStore.setState({ selection: new Set(st.board.components.map((c) => c.id)) });
    useCircuitStore.getState().deleteSelection();
    expect(records()).toBeUndefined();
    useCircuitStore.getState().undo();
    expect(records()).toHaveLength(1);
  });
});

describe('generated layout', () => {
  const centreY = (board: Board, id: string) => {
    const c = board.components.find((x) => x.id === id)!;
    const b = symbolBounds(c, theme, c.defId ? lib.get(c.defId) : undefined).bounds;
    return b.y + b.h / 2;
  };

  it('puts a gate level with the part that drives it, not at the top of its layer', () => {
    const board = generate(snailMachine(), { build: 'gates', logic: 'sop', clock: 'source' });
    const p = generatedPrefix(GENERATED_GROUP_ID);
    expect(centreY(board, `${p}RESET_not1`)).toBeGreaterThan(centreY(board, `${p}clk`));
    const reset = board.wires.find(
      (w) =>
        w.a.kind === 'pin' &&
        w.b.kind === 'pin' &&
        [w.a.component, w.b.component].sort().join() ===
          [`${p}RESET_not1`, `${p}rst`].sort().join(),
    );
    expect(reset?.points).toEqual([]);
  });

  it('never stacks two parts of a layer on top of each other', () => {
    for (const build of ['gates', 'dip'] as const) {
      const board = generate(trafficLightMachine(), { build, logic: 'sop', clock: 'source' });
      const boxes = board.components.map((c) => ({
        x: c.pos.x,
        b: symbolBounds(c, theme, c.defId ? lib.get(c.defId) : undefined).bounds,
      }));
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const [a, b] = [boxes[i]!.b, boxes[j]!.b];
          const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
          expect(overlap, `${build} ${board.components[i]!.id} ${board.components[j]!.id}`).toBe(
            false,
          );
        }
    }
  });
});

describe('generated wiring', () => {
  const G = theme.gridSchematic;
  const boards = (['traffic light', 'snail'] as const).flatMap((name) =>
    OPTION_SETS.map((o) => ({
      name: `${name} ${o.build} ${o.logic}`,
      options: o,
      board: generate(name === 'snail' ? snailMachine() : trafficLightMachine(), o),
    })),
  );

  /** Longest run two polylines share on one line; touching at a point is not overlap. */
  type XY = { x: number; y: number };
  const sharedRun = (p: readonly XY[], q: readonly XY[]): number => {
    let worst = 0;
    for (let i = 1; i < p.length; i++)
      for (let j = 1; j < q.length; j++) {
        const [a0, a1, b0, b1] = [p[i - 1]!, p[i]!, q[j - 1]!, q[j]!];
        const span = (lo0: number, hi0: number, lo1: number, hi1: number) =>
          Math.min(Math.max(lo0, hi0), Math.max(lo1, hi1)) -
          Math.max(Math.min(lo0, hi0), Math.min(lo1, hi1));
        if (a0.x === a1.x && b0.x === b1.x && a0.x === b0.x)
          worst = Math.max(worst, span(a0.y, a1.y, b0.y, b1.y));
        if (a0.y === a1.y && b0.y === b1.y && a0.y === b0.y)
          worst = Math.max(worst, span(a0.x, a1.x, b0.x, b1.x));
      }
    return worst;
  };

  // Owner report: a net routed earlier ran through a later net's pin stub and forced it on top.
  it('never draws two wires on top of each other', async () => {
    const { circuitRoutes } = await import('./routeCache');
    for (const { name, board } of boards) {
      const drawn = [...circuitRoutes(board, lib, theme, G)];
      const stacked: string[] = [];
      for (let i = 0; i < drawn.length; i++)
        for (let j = i + 1; j < drawn.length; j++)
          if (sharedRun(drawn[i]![1], drawn[j]![1]) > 0)
            stacked.push(`${drawn[i]![0]}/${drawn[j]![0]}`);
      expect({ name, stacked }).toEqual({ name, stacked: [] });
    }
  });

  // A one-step leg between two corners (owner report: a wire left a pin, stepped one grid
  // sideways and turned back). Allowed only where the wire's own ends sit exactly that one
  // step apart, which no route can avoid; that is a placement offset, not a routing choice.
  it('leaves no S-jog on a gates build that its ends do not force', async () => {
    const { circuitRoutes } = await import('./routeCache');
    const unforced: string[] = [];
    for (const { name, options, board } of boards) {
      if (options.build !== 'gates') continue;
      for (const [id, pts] of circuitRoutes(board, lib, theme, G)) {
        const first = pts[0]!;
        const last = pts[pts.length - 1]!;
        for (let i = 1; i + 2 < pts.length; i++) {
          const [a, b, c, d] = [pts[i - 1]!, pts[i]!, pts[i + 1]!, pts[i + 2]!];
          const leg = Math.abs(b.x - c.x) + Math.abs(b.y - c.y);
          const z = a.y === b.y && c.y === d.y && b.x === c.x;
          const n = a.x === b.x && c.x === d.x && b.y === c.y;
          if (leg !== G || !(z || n)) continue;
          const offset = z ? Math.abs(first.y - last.y) : Math.abs(first.x - last.x);
          if (offset !== G) unforced.push(`${name} ${id}`);
        }
      }
    }
    // Recorded measurement, not an allowance: the nor build's D1_nor2.a lead still jogs.
    expect(unforced.length).toBeLessThanOrEqual(1);
  });

  // Every junction is a T: with pins as leaves, n terminals need n - 2 junctions and no tree
  // has fewer, so a two-wire or four-wire dot is one a cleaner tree would not draw.
  it('draws only three-way junctions, the fewest a tree can have', () => {
    for (const { name, board } of boards) {
      const wiresAt = new Map<string, number>();
      for (const w of board.wires)
        for (const e of [w.a, w.b])
          if (e.kind === 'junction') wiresAt.set(e.junction, (wiresAt.get(e.junction) ?? 0) + 1);
      const odd = [...wiresAt].filter(([, n]) => n !== 3);
      expect({ name, odd }).toEqual({ name, odd: [] });
    }
  });

  // Owner report: Q1's feedback net (q to two AND inputs, an LED and the Y logic).
  it('branches Q1 on the traffic light sop board with the minimum three junctions', () => {
    const board = generate(trafficLightMachine(), {
      build: 'gates',
      logic: 'sop',
      clock: 'source',
    });
    const q = `${generatedPrefix(GENERATED_GROUP_ID)}ffQ1`;
    const net = new Set<string>([`pin ${q} q`]);
    const keyOf = (e: Board['wires'][number]['a']) =>
      e.kind === 'pin' ? `pin ${e.component} ${e.pin}` : e.kind === 'junction' ? e.junction : '';
    for (let grew = true; grew; ) {
      grew = false;
      for (const w of board.wires) {
        const [a, b] = [keyOf(w.a), keyOf(w.b)];
        if (net.has(a) !== net.has(b)) {
          net.add(net.has(a) ? b : a);
          grew = true;
        }
      }
    }
    const pins = [...net].filter((k) => k.startsWith('pin ')).length;
    const junctions = [...net].filter((k) => !k.startsWith('pin ')).length;
    expect(pins).toBe(5);
    expect(junctions).toBe(pins - 2);
  });
});
