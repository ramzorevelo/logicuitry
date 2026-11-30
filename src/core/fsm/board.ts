import { compile, type CompiledCircuit } from '../model/compile';
import type { Board, ChipLibrary, StateMachine } from '../model/types';
import { resolveInputNet, resolveOutputNet } from '../boolean/truthTable';
import { lowerCircuit, lowerLibrary } from '../gates/lower';
import { dedupTerminals, type TerminalRef } from '../gates/reach';
import { INPUT_TERMINAL_KINDS, OUTPUT_TERMINAL_KINDS, terminalRefs } from '../gates/verify';
import { analyzeStateMachine, type StateMachineResult } from './analyze';

/** A terminal as table columns: the bare path at width 1, else `path[b]` MSB first. */
function bitColumns(
  circuit: CompiledCircuit,
  ref: TerminalRef,
  resolve: typeof resolveInputNet,
): string[] {
  const width = circuit.nets[resolve(circuit, ref.path)]!.width;
  if (width === 1) return [ref.path];
  return Array.from({ length: width }, (_, i) => `${ref.path}[${width - 1 - i}]`);
}

/** The board's terminals, one per net, as Analyze reads them. */
export function boardTerminals(
  circuit: CompiledCircuit,
  board: Board,
): { inputs: string[]; outputs: string[] } {
  const side = (kinds: ReadonlySet<string>, resolve: typeof resolveInputNet) =>
    dedupTerminals(circuit, terminalRefs(board, kinds), resolve).flatMap((r) =>
      bitColumns(circuit, r, resolve),
    );
  return {
    inputs: side(INPUT_TERMINAL_KINDS, resolveInputNet),
    outputs: side(OUTPUT_TERMINAL_KINDS, resolveOutputNet),
  };
}

/** Compiles a board as Analyze does and analyses it, bits ordered by its own records by default. */
export function analyzeBoardStateMachine(
  board: Board,
  lib: ChipLibrary,
  stateMachines: readonly StateMachine[] | undefined = board.stateMachines,
): StateMachineResult {
  const circuit = compile(lowerCircuit(board), lowerLibrary(lib));
  const { inputs, outputs } = boardTerminals(circuit, board);
  return analyzeStateMachine(circuit, inputs, outputs, { stateMachines });
}
