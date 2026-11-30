// Shared builders for the fsm tests: a board from parts and pin-to-pin links.

import type { Board, Component } from '../model/types';
import { board, wire } from '../model/testFixtures';
import { analyzeBoardStateMachine } from './board';
import type { MachineAnalysis, StateMachineAnalysis, StateMachineResult } from './analyze';
import type { FsmRefusal } from './refusal';
import type { StateMachine } from '../model/types';
import * as bv from '../value/busValue';

/** `a.pin-b.pin` links, e.g. `clk.y-ff.clk`. */
export function circuit(parts: Component[], links: string[], over: Partial<Board> = {}): Board {
  const wires = links.map((link, i) => {
    const [from, to] = link.split('-') as [string, string];
    const end = (s: string): [string, string] => {
      const dot = s.lastIndexOf('.');
      return [s.slice(0, dot), s.slice(dot + 1)];
    };
    return wire(`w${i}`, end(from), end(to));
  });
  return board({ components: parts, wires, ...over });
}

export function analyze(b: Board, machines?: readonly StateMachine[]): StateMachineResult {
  return analyzeBoardStateMachine(b, new Map(), machines);
}

export function boardAnalysisOf(
  b: Board,
  machines?: readonly StateMachine[],
): StateMachineAnalysis {
  const r = analyze(b, machines);
  if (!r.ok) throw new Error(`refused: ${r.refusal.message}`);
  return r.analysis;
}

export type SingleMachine = Omit<StateMachineAnalysis, 'machines'> & MachineAnalysis;

/** A board that analyses as one machine: board-wide and machine fields side by side. */
export function singleMachine(a: StateMachineAnalysis): SingleMachine {
  const { machines, ...shared } = a;
  if (machines.length !== 1) throw new Error(`expected one machine, got ${machines.length}`);
  return { ...shared, ...machines[0]! };
}

export function analysisOf(b: Board, machines?: readonly StateMachine[]): SingleMachine {
  return singleMachine(boardAnalysisOf(b, machines));
}

export function refusalOf(b: Board): FsmRefusal {
  const r = analyze(b);
  if (r.ok) throw new Error('expected a refusal');
  return r.refusal;
}

/** The next-state table as `[code][row]` binary strings, X/Z shown. */
export function nextTable(a: MachineAnalysis): string[][] {
  return a.next.map((rows) => rows.map((v) => bv.toString(v, a.bits.length)));
}

/** Output `j` as `[code][row]` strings. */
export function outputColumn(a: MachineAnalysis, j: number): string[][] {
  return a.outputTable.map((rows) => rows.map((o) => bv.toString(o[j]!, 1)));
}
