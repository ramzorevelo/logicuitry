import type { CompiledCircuit } from '../model/compile';
import type { StateMachine } from '../model/types';
import { BooleanEvalError } from '../boolean/evaluate';
import {
  buildTruthTable,
  MAX_TABLE_INPUTS,
  parseBitPath,
  resolveInputNet,
  resolveOutputNet,
} from '../boolean/truthTable';
import { resolveOver } from '../sim/primitives/sequential';
import * as bv from '../value/busValue';
import type { BusValue } from '../value/busValue';
import { orderStateBits, stateBitsOf, type BitOrder, type StateBit } from './bitOrder';
import {
  findClock,
  findFlipFlops,
  loopAfterCut,
  loopRefusal,
  refuseStructure,
  type InputColumn,
} from './cut';
import { reachableFrom, transitionsOf, type Transition } from './graph';
import { projectPart, splitMachines } from './machines';
import { refusal, type FsmRefusal } from './refusal';
import { analyzeReset, asyncColumns, asyncLevels, type ResetState } from './reset';
import { asyncSupport, inputRoles } from './signals';

export type OutputKind = 'moore' | 'mealy';

export interface FsmState {
  code: number;
  reachable: boolean;
  /** Input rows whose next state has an X or Z bit, so no edge leaves on them. */
  unknownRows: number[];
}

/** One state machine: the whole board, or one encoding record's share of it. */
export interface MachineAnalysis {
  /** The encoding record this machine is or was ordered by; null when none. */
  id: string | null;
  name: string | null;
  /** MSB first: bit 0 of this list is the code's top bit. */
  bits: StateBit[];
  bitOrder: BitOrder;
  /** The output columns this machine drives. */
  outputs: string[];
  /** `[code][row]`: the code after the next clock edge, bits MSB first, as the flip-flops store it (Z reads X). */
  next: BusValue[][];
  /** `[code][row][output]`: each output between edges. */
  outputTable: BusValue[][][];
  /** Moore when an output is the same on every input row of every code. */
  outputKinds: OutputKind[];
  reset: ResetState;
  /** Codes reachable from reset, ascending; empty without a reset state. */
  reachable: number[];
  states: FsmState[];
  transitions: Transition[];
}

/** An output left out of every table: it shows the clock or a reset line, not the state. */
export interface ExcludedOutput {
  path: string;
  shows: 'clock' | 'reset';
}

export interface StateMachineAnalysis {
  /** One per encoding record when the records split the board, else exactly one. */
  machines: MachineAnalysis[];
  /** Why the board's records did not split it into machines; null when they did or could not apply. */
  notSplit: string | null;
  /** Table variables after the clock and reset-only lines, MSB first over a row; shared by every machine. */
  inputs: string[];
  /** Path of the clock source (a Clock part, switch or In port). */
  clock: string;
  /** Inputs reaching only PRE/CLR, held released in the tables. */
  resetInputs: string[];
  /** Spare flip-flops that drive nothing and are tied off or left open. */
  unusedFlipFlops: string[];
  excludedOutputs: ExcludedOutput[];
}

export type StateMachineResult =
  | { ok: true; analysis: StateMachineAnalysis }
  | { ok: false; refusal: FsmRefusal };

const refused = (r: FsmRefusal): StateMachineResult => ({ ok: false, refusal: r });
const isRefusal = (v: object): v is FsmRefusal => 'kind' in v && 'message' in v;
const laneKey = (net: number, lane: number) => `${net}:${lane}`;

function codeOf(value: BusValue, width: number): number | null {
  return bv.isFullyKnown(value, width) ? value.v & bv.widthMask(width) : null;
}

/** A state bit's next value: D at the edge unless PRE or CLR holds it, as the `dff` does. */
function nextBit(d: BusValue, pre: 0 | 1 | null, clr: 0 | 1 | null): BusValue {
  const one = bv.known(1, 1);
  const zero = bv.known(0, 1);
  return resolveOver([pre, clr], 1, ([p, c]) => (p ? one : c ? zero : bv.buf(d, 1)));
}

/**
 * Sequential analysis of a flattened circuit: the flip-flops are cut, Q
 * becomes a table input and D a table output, and the combinational rest runs
 * through the truth-table builder. `inputPaths` and `outputPaths` are the
 * board's terminals as `buildTruthTable` takes them; the clock and reset-only
 * lines are taken out of both here.
 */
export function analyzeStateMachine(
  circuit: CompiledCircuit,
  inputPaths: readonly string[],
  outputPaths: readonly string[],
  options: { stateMachines?: readonly StateMachine[] | undefined } = {},
): StateMachineResult {
  const structural = refuseStructure(circuit);
  if (structural) return refused(structural);

  const inputs: InputColumn[] = inputPaths.map((path) => {
    const { base, bit } = parseBitPath(path);
    return { path, net: resolveInputNet(circuit, base), bit: bit ?? 0 };
  });
  const { used, unused } = findFlipFlops(circuit, new Set(inputs.map((i) => i.net)));
  if (used.length === 0)
    return refused(
      refusal('noFlipFlops', 'The board has no flip-flop in use, so it has no state table'),
    );

  const clock = findClock(circuit, used, inputs);
  if (isRefusal(clock)) return refused(clock);

  const loop = loopAfterCut(circuit);
  if (loop.length > 0) return refused(loopRefusal(circuit, loop));

  const support = asyncSupport(circuit, used);
  if (!(support instanceof Set)) return refused(support);

  const clockKey = laneKey(clock.at.net, clock.at.lane);
  const roles = inputRoles(
    circuit,
    inputs.filter((i) => laneKey(i.net, i.bit) !== clockKey),
    used,
  );
  const ordered = orderStateBits(circuit, stateBitsOf(circuit, used), options.stateMachines);
  const bits = ordered.bits;
  const variableCount = bits.length + roles.variables.length;
  if (variableCount > MAX_TABLE_INPUTS)
    return refused(
      refusal(
        'tooManyVariables',
        `${bits.length} state bits and ${roles.variables.length} inputs make ${variableCount} variables: the analysis handles up to ${MAX_TABLE_INPUTS}`,
      ),
    );

  const columnOf = new Map(inputs.map((i) => [i.path, i]));
  const supportInputs = roles.variables.filter((p) => support.has(columnOf.get(p)!.net));
  const { kept, excluded } = splitOutputs(
    circuit,
    outputPaths,
    new Set(clock.lanes.map((l) => laneKey(l.net, l.lane))),
    new Set(roles.resetOnly.map((p) => laneKey(columnOf.get(p)!.net, columnOf.get(p)!.bit))),
  );

  try {
    const resetOf = (machineBits: readonly StateBit[]) =>
      analyzeReset(circuit, used, machineBits, roles.resetOnly, supportInputs);
    const productReset = resetOf(bits);
    if (isRefusal(productReset)) return refused(productReset);
    const product = tables(circuit, bits, roles.variables, kept, productReset.released);
    const split = splitMachines(
      circuit,
      bits,
      options.stateMachines ?? [],
      product.next,
      product.outputTable,
      kept,
    );
    const machines: MachineAnalysis[] = [];
    if (split.parts) {
      for (const part of split.parts) {
        const reset = resetOf(part.bits);
        if (isRefusal(reset)) return refused(reset);
        machines.push(
          machineOf({
            id: part.record.id,
            name: part.record.name,
            bits: part.bits,
            bitOrder: 'record',
            outputs: part.outputs.map((o) => kept[o]!),
            ...projectPart(bits, part, product.next, product.outputTable),
            reset: reset.reset,
            inputs: roles.variables,
          }),
        );
      }
    } else {
      const record = options.stateMachines?.find((m) => m.id === ordered.machineId);
      machines.push(
        machineOf({
          id: record?.id ?? null,
          name: record?.name ?? null,
          bits,
          bitOrder: ordered.order,
          outputs: kept,
          ...product,
          reset: productReset.reset,
          inputs: roles.variables,
        }),
      );
    }
    return {
      ok: true,
      analysis: {
        machines,
        notSplit: split.reason,
        inputs: roles.variables,
        clock: clock.source,
        resetInputs: roles.resetOnly,
        unusedFlipFlops: unused.map((ff) => ff.path),
        excludedOutputs: excluded,
      },
    };
  } catch (e) {
    if (e instanceof BooleanEvalError && e.constructor === BooleanEvalError)
      return refused(
        refusal(
          'combinationalLoop',
          'A combinational loop is left after cutting at the flip-flops',
        ),
      );
    throw e;
  }
}

/**
 * SPEC: outputs on a clock or reset-only lane leave the tables: the table holds the
 * clock still and reset released, so any value shown there would be made up.
 */
function splitOutputs(
  circuit: CompiledCircuit,
  outputPaths: readonly string[],
  clockLanes: ReadonlySet<string>,
  resetLanes: ReadonlySet<string>,
): { kept: string[]; excluded: ExcludedOutput[] } {
  const kept: string[] = [];
  const excluded: ExcludedOutput[] = [];
  for (const path of outputPaths) {
    const { base, bit } = parseBitPath(path);
    const key = laneKey(resolveOutputNet(circuit, base), bit ?? 0);
    if (clockLanes.has(key)) excluded.push({ path, shows: 'clock' });
    else if (resetLanes.has(key)) excluded.push({ path, shows: 'reset' });
    else kept.push(path);
  }
  return { kept, excluded };
}

function machineOf(
  m: Omit<MachineAnalysis, 'outputKinds' | 'reachable' | 'states' | 'transitions'> & {
    inputs: readonly string[];
  },
): MachineAnalysis {
  const { inputs, ...rest } = m;
  return {
    ...rest,
    outputKinds: outputKindsOf(m.outputTable, m.outputs.length),
    ...derived(m.next, m.bits.length, inputs, m.reset),
  };
}

function tables(
  circuit: CompiledCircuit,
  bits: readonly StateBit[],
  variables: readonly string[],
  outputPaths: readonly string[],
  released: { path: string; value: 0 | 1 }[],
): { next: BusValue[][]; outputTable: BusValue[][][] } {
  const flops = [...new Set(bits.map((b) => b.flipFlop))];
  const dCols = bits.map((b) =>
    b.flipFlop.width === 1 ? `${b.flipFlop.path}.d` : `${b.flipFlop.path}.d[${b.lane}]`,
  );
  const asyncCols = flops.map(asyncColumns);
  const table = buildTruthTable(
    circuit,
    [...bits.map((b) => b.path), ...variables],
    [...dCols, ...asyncCols.flat(), ...outputPaths],
    { held: released, complements: new Map(flops.map((ff) => [ff.qn, ff.q])) },
  );
  const rowsPerCode = 2 ** variables.length;
  const codes = 2 ** bits.length;
  const next: BusValue[][] = [];
  const outputTable: BusValue[][][] = [];
  for (let code = 0; code < codes; code++) {
    const nextRow: BusValue[] = [];
    const outRow: BusValue[][] = [];
    for (let row = 0; row < rowsPerCode; row++) {
      const values = table.rows[code * rowsPerCode + row]!;
      let col = bits.length;
      const levels = new Map(
        flops.map((ff, i) => {
          const width = asyncCols[i]!.length;
          const l = asyncLevels(ff, values.slice(col, col + width));
          col += width;
          return [ff, l] as const;
        }),
      );
      const lanes = bits.map((b, i) => {
        const { pre, clr } = levels.get(b.flipFlop)!;
        return { value: nextBit(values[i]!, pre, clr), width: 1 };
      });
      nextRow.push(bv.concat(lanes.reverse()));
      outRow.push(values.slice(col));
    }
    next.push(nextRow);
    outputTable.push(outRow);
  }
  return { next, outputTable };
}

function derived(
  next: BusValue[][],
  width: number,
  inputs: readonly string[],
  reset: ResetState,
): Pick<MachineAnalysis, 'reachable' | 'states' | 'transitions'> {
  const codes = next.map((rows) => rows.map((v) => codeOf(v, width)));
  const transitions = transitionsOf(codes, inputs);
  const reachable = reset.code === null ? [] : reachableFrom(reset.code, transitions);
  const reach = new Set(reachable);
  const states = codes.map((rows, code) => ({
    code,
    reachable: reach.has(code),
    unknownRows: rows.flatMap((c, row) => (c === null ? [row] : [])),
  }));
  return { reachable, states, transitions };
}

/** Moore when the output never changes across the input rows of any code, over every code. */
function outputKindsOf(outputTable: BusValue[][][], count: number): OutputKind[] {
  return Array.from({ length: count }, (_, j) =>
    outputTable.every((rows) => rows.every((row) => bv.equal(row[j]!, rows[0]![j]!)))
      ? 'moore'
      : 'mealy',
  );
}
