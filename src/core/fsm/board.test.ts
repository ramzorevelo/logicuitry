import { describe, expect, it } from 'vitest';
import type { Board, ChipDef, ChipLibrary, StateMachine } from '../model/types';
import { comp, wire } from '../model/testFixtures';
import { builtinChipLibrary } from '../parts/packages';
import { EXAMPLES } from '../../examples/index';
import { analyzeBoardStateMachine } from './board';
import { nextTable, outputColumn, singleMachine } from './fsmFixtures';
import type { StateMachineAnalysis } from './analyze';

const exampleBoard = (id: string): Board => EXAMPLES.find((x) => x.id === id)!.board;

function analyse(board: Board, machines?: readonly StateMachine[]): StateMachineAnalysis {
  const e = EXAMPLES.find((x) => x.id === board.id);
  const lib: ChipLibrary = new Map<string, ChipDef>([
    ...builtinChipLibrary(),
    ...(e?.chips ?? []).map((d): [string, ChipDef] => [d.id, d]),
  ]);
  const r = analyzeBoardStateMachine(board, lib, machines);
  if (!r.ok) throw new Error(r.refusal.message);
  return r.analysis;
}

/** The example with its own records left out. */
const noRecords = (id: string) => singleMachine(analyse(exampleBoard(id), []));

describe('divide-by-3 counter example', () => {
  const a = noRecords('divide-by-three-counter');

  it('cuts the 74LS74 into S1 S0 with /RST as reset and no table input', () => {
    expect(a.bits.map((b) => b.label)).toEqual(['S1', 'S0']);
    expect(a.inputs).toEqual([]);
    expect(a.resetInputs).toEqual(['main//RST']);
    expect(a.clock).toBe('main/CLK');
  });

  it('steps 00 -> 01 -> 10 -> 00 from reset, 11 unreachable', () => {
    expect(a.reset).toEqual({ code: 0 });
    expect(nextTable(a)).toEqual([['01'], ['10'], ['00'], ['10']]);
    expect(a.reachable).toEqual([0, 1, 2]);
    expect(a.states[3]!.reachable).toBe(false);
  });

  it('has a Moore output Y, high in S0 only', () => {
    const y = a.outputs.indexOf('main/ly');
    expect(a.outputKinds[y]).toBe('moore');
    expect(outputColumn(a, y)).toEqual([['1'], ['0'], ['0'], ['0']]);
  });

  it('orders by its own record, one machine named for it', () => {
    const own = singleMachine(analyse(exampleBoard('divide-by-three-counter')));
    expect(own.bitOrder).toBe('record');
    expect(own.id).not.toBeNull();
    expect(own.bits.map((b) => b.label)).toEqual(['S1', 'S0']);
    expect(own.notSplit).toBeNull();
  });

  it('leaves an LED on CLK or /RST out of the tables, never a made-up value', () => {
    const b = exampleBoard('divide-by-three-counter');
    const extra = {
      ...b,
      components: [
        ...b.components,
        comp('lclk', 'led', undefined, 'TICK'),
        comp('nclk', 'netlabel', undefined, 'CLK'),
        comp('lrst', 'led', undefined, 'RSTLED'),
        comp('nrst', 'netlabel', undefined, '/RST'),
      ],
      wires: [
        ...b.wires,
        wire('wclk', ['lclk', 'a'], ['nclk', 'a']),
        wire('wrst', ['lrst', 'a'], ['nrst', 'a']),
      ],
    };
    const a2 = singleMachine(analyse(extra, []));
    expect(a2.excludedOutputs).toEqual([
      { path: 'main/TICK', shows: 'clock' },
      { path: 'main/RSTLED', shows: 'reset' },
    ]);
    expect(a2.outputs).not.toContain('main/TICK');
    expect(a2.outputTable[0]![0]!).toHaveLength(a.outputs.length);
    expect(nextTable(a2)).toEqual(nextTable(a));
  });
});

// SPEC: without records the side-by-side board shares A, CLK and /RST, so it
// reads as one 3-bit product machine (Q, S1, S0); its own two records split it
// into the Moore and the Mealy machine the lesson teaches.
describe('Moore and Mealy 01 recognizers example', () => {
  const product = noRecords('moore-and-mealy-01-recognizers');

  it('without records is one 3-bit machine on A, the spare flip-flop left out', () => {
    expect(product.bits.map((b) => b.label)).toEqual(['Q', 'S1', 'S0']);
    expect(product.inputs).toEqual(['main/A']);
    expect(product.resetInputs).toEqual(['main//RST']);
    expect(product.unusedFlipFlops).toEqual(['main/u2:74LS74/u2']);
    expect(product.reset).toEqual({ code: 0 });
    expect(nextTable(product)[0]).toEqual(['101', '000']);
    expect(product.reachable).toEqual([0, 2, 5]);
  });

  const split = analyse(exampleBoard('moore-and-mealy-01-recognizers'));
  const [moore, mealy] = split.machines;

  it('splits by its own records into the Moore and the Mealy machine', () => {
    expect(split.notSplit).toBeNull();
    expect(split.machines.map((m) => m.name)).toEqual(['Moore', 'Mealy']);
    expect(moore!.bits.map((b) => b.label)).toEqual(['S1', 'S0']);
    expect(mealy!.bits.map((b) => b.label)).toEqual(['Q']);
  });

  it('gives the Moore machine three reachable states and a Moore Y over S1', () => {
    expect(moore!.reset).toEqual({ code: 0 });
    expect(moore!.reachable).toEqual([0, 1, 2]);
    expect(nextTable(moore!)).toEqual([
      ['01', '00'],
      ['01', '10'],
      ['01', '00'],
      ['01', '10'],
    ]);
    expect(moore!.outputs).toEqual(['main/ls1', 'main/ls0']);
    expect(moore!.outputKinds).toEqual(['moore', 'moore']);
    expect(outputColumn(moore!, 0).map((r) => r[0])).toEqual(['0', '0', '1', '1']);
  });

  it('gives the Mealy machine two reachable states and a Mealy Y over Q and A', () => {
    expect(mealy!.reset).toEqual({ code: 0 });
    expect(mealy!.reachable).toEqual([0, 1]);
    expect(nextTable(mealy!)).toEqual([
      ['1', '0'],
      ['1', '0'],
    ]);
    const y = mealy!.outputs.indexOf('main/lmealy');
    expect(mealy!.outputKinds[y]).toBe('mealy');
    expect(outputColumn(mealy!, y)).toEqual([
      ['0', '0'],
      ['0', '1'],
    ]);
  });
});
