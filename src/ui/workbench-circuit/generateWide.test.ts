import { describe, expect, it } from 'vitest';
import { resolveOutputNet } from '../../core/boolean/truthTable';
import { trafficLightMachine } from '../../core/fsm/examples';
import { GENERATED_CLOCK_PS as P } from '../../core/fsm/synth';
import { outputsNow, stepMachine } from '../../core/fsm/step';
import type { Machine } from '../../core/fsm/types';
import { compile } from '../../core/model/compile';
import type { FsmGenOptions } from '../../core/model/types';
import { builtinChipLibrary } from '../../core/parts/packages';
import { idealDelay } from '../../core/sim/delay';
import { Simulator } from '../../core/sim/kernel';
import { makeTestTheme } from '../../render/theme.fixture';
import '../../render/glyphs/io';
import '../../render/glyphs/gates';
import '../../render/glyphs/chip';
import '../../render/glyphs/power';
import { generatedBoard } from './fsmBoard';
import { starterBoard } from './circuitStore';

const lib = builtinChipLibrary();

/** A ring of n states, one-hot, LB high in every one so its OR is n wide. */
function ring(n: number): Machine {
  const base = trafficLightMachine();
  const ids = Array.from({ length: n }, (_, i) => `s${i}`);
  return {
    ...base,
    states: ids.map((id, i) => ({
      id,
      name: `S${i}`,
      x: 100 * i,
      y: 100,
      outputs: {
        LA: i % 4 === 3 ? '11' : i % 4 === 2 ? '10' : i % 4 === 1 ? '01' : '00',
        LB: '10',
      },
    })),
    arrows: ids.map((id, i) => ({ id: `a${i}`, from: id, to: ids[(i + 1) % n]!, cond: '1' })),
    reset: 's0',
    encoding: { kind: 'onehot' },
  };
}

const OPTION_SETS: FsmGenOptions[] = (['gates', 'dip'] as const).flatMap((build) =>
  (['sop', 'nand', 'nor'] as const).map((logic) => ({ build, logic, clock: 'source' as const })),
);

describe.each([9, 17])('one-hot ring of %i states', (n) => {
  it.each(OPTION_SETS.map((o) => [`${o.build} ${o.logic}`, o] as const))(
    'generates and follows the stepper, %s',
    (_name, options) => {
      const m = ring(n);
      const result = generatedBoard(m, options, starterBoard(), makeTestTheme(), lib);
      if (!result.ok) throw new Error(result.reason);
      const board = result.board;
      const group = board.groups![0]!.name;
      const path = (label: string) => `main/${group}/${label}`;
      const circuit = compile(board, lib);
      const sim = new Simulator(circuit, idealDelay);
      sim.powerOn();
      sim.setButtonPressed(path('RESET'), true);
      sim.start();
      for (const name of m.inputs) sim.setToggle(path(name), false);
      const labels = ['LA1', 'LA0', 'LB1', 'LB0'];
      const nets = labels.map((l) => resolveOutputNet(circuit, path(l)));
      const read = () =>
        nets
          .map((net) => {
            const v = sim.netValue(net);
            return v.x || v.z ? 'X' : String(v.v);
          })
          .join('');
      sim.runUntil((0 + 0.75) * P);
      sim.setButtonPressed(path('RESET'), false);
      let state = m.reset;
      for (let cycle = 0; cycle < n + 3; cycle++) {
        if (cycle > 0) {
          const step = stepMachine(m, state, { TA: 0, TB: 0 });
          if (!step.ok) throw new Error(step.reason);
          state = step.next;
          sim.runUntil((cycle + 0.75) * P);
        }
        const want = outputsNow(m, state, { TA: 0, TB: 0 })!;
        expect(read(), `cycle ${cycle} in ${state}`).toBe(`${want['LA']}${want['LB']}`);
      }
    },
    30_000,
  );
});
