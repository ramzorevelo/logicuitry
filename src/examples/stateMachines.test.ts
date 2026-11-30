import { describe, expect, it } from 'vitest';
import { EXAMPLES } from './index';
import { compile } from '../core/model/compile';
import { builtinChipLibrary } from '../core/parts/packages';
import { Simulator } from '../core/sim/kernel';
import { idealDelay } from '../core/sim/delay';
import { stateBitSamples } from '../core/timing/stateTrack';
import { buildTraceView } from '../core/timing/traceView';
import { sanitizeStateMachines } from '../core/model/stateMachine';

const example = (id: string) => EXAMPLES.find((e) => e.id === id)!;

describe('state records of the phase 0 examples', () => {
  for (const id of ['divide-by-three-counter', 'moore-and-mealy-01-recognizers']) {
    it(`${id}: every record is valid and every bit path resolves to a net`, () => {
      const { board } = example(id);
      const machines = board.stateMachines!;
      expect(sanitizeStateMachines(machines)).toEqual(machines);
      const circuit = compile(board, builtinChipLibrary());
      for (const m of machines)
        for (const path of m.bits) expect(circuit.pathToNet.has(path), path).toBe(true);
    });
  }

  it('the divide-by-3 track walks S0, S1, S2 once reset is released', () => {
    const { board } = example('divide-by-three-counter');
    const circuit = compile(board, builtinChipLibrary());
    const sim = new Simulator(circuit, idealDelay);
    sim.powerOn();
    sim.start();
    sim.runUntil(450_000);
    sim.setToggle('main//RST', true);
    sim.runUntil(3_000_000);
    const records = sim.traceRecords();
    expect(
      stateBitSamples(board.stateMachines![0]!, circuit, records).times.length,
    ).toBeGreaterThan(0);
    const track = buildTraceView(board, circuit, records, { spanEnd: sim.time }).tracks[0]!;
    const labels = track.segments.map((s) => s.label);
    expect(labels).toContain('S0');
    expect(labels).toContain('S1');
    expect(labels).toContain('S2');
    expect(labels.slice(labels.indexOf('S0')).some((l) => l.includes('?'))).toBe(false);
  });
});
