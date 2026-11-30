// Exhaustive truth-table evaluation over a flattened CompiledCircuit, keyed
// by input/output *paths* (not net indices) so two structurally different
// compiles of "the same circuit" -- e.g. before/after a legal bubble-push --
// can still be compared row-for-row.

import type { CompiledCircuit } from '../model/compile';
import * as bv from '../value/busValue';
import type { BusValue } from '../value/busValue';
import { getPrimitive } from '../sim/primitives/registry';
import { inputSlotPins } from '../model/pinSlots';
import { STATEFUL_KINDS } from '../sim/primitives/sequential';
import { BooleanEvalError, evaluateNets } from './evaluate';

/** Inputs ≤8 -> ≤256 rows, exhaustive and instant. */
export const MAX_TABLE_INPUTS = 8;

/** Terminal column address: a bare `path` (must resolve to a 1-bit net) or
 *  `path[i]` selecting bit i of a width-w terminal (M6.6 multi-bit Analyze). */
export function parseBitPath(p: string): { base: string; bit?: number } {
  const m = /^(.*)\[(\d+)\]$/.exec(p);
  return m ? { base: m[1]!, bit: Number(m[2]) } : { base: p };
}

export interface TruthTable {
  inputPaths: readonly string[];
  outputPaths: readonly string[];
  /** One entry per row (2^inputPaths.length), row index = input bits MSB-first over inputPaths. */
  rows: readonly (readonly BusValue[])[];
}

/** Net behind a terminal path: a source primitive's sole output, or -- for a
 *  pure-label terminal (top-level ports compile to no primitive) -- the
 *  net carrying that path as an alias (`main/<id>.y` etc.). */
export function resolveInputNet(circuit: CompiledCircuit, path: string): number {
  const i = circuit.pathToPrimitive.get(path);
  if (i !== undefined) {
    const net = circuit.primitives[i]!.outputs[0];
    if (net === undefined) throw new RangeError(`primitive at '${path}' has no output net`);
    return net;
  }
  const net = circuit.pathToNet.get(path);
  if (net === undefined) throw new RangeError(`no primitive or net at path '${path}'`);
  return net;
}

/** Net read by the sink primitive at `path` (its sole 'a' input), the aliased
 *  net itself for a pure-label terminal path, or the named input pin when the
 *  path carries one: a multi-input observer like a 7-segment display is one
 *  terminal per segment, so `main/DS1.a` has to resolve to that pin's own net
 *  rather than to the component's first. */
export function resolveOutputNet(circuit: CompiledCircuit, path: string): number {
  const i = circuit.pathToPrimitive.get(path);
  if (i !== undefined) {
    const net = circuit.primitives[i]!.inputs[0];
    if (net === undefined) throw new RangeError(`primitive at '${path}' has no input net`);
    return net;
  }
  const net = circuit.pathToNet.get(path);
  if (net !== undefined) return net;
  const pinNet = resolveInputPinNet(circuit, path);
  if (pinNet !== undefined) return pinNet;
  throw new RangeError(`no primitive or net at path '${path}'`);
}

function resolveInputPinNet(circuit: CompiledCircuit, path: string): number | undefined {
  const dot = path.lastIndexOf('.');
  if (dot <= 0) return undefined;
  const owner = circuit.pathToPrimitive.get(path.slice(0, dot));
  if (owner === undefined) return undefined;
  const prim = circuit.primitives[owner]!;
  const pinName = path.slice(dot + 1);
  const index = inputSlotPins(getPrimitive(prim.kind).pins(prim.params)).findIndex(
    (p) => p.name === pinName,
  );
  return index < 0 ? undefined : prim.inputs[index];
}

/** A flip-flop, latch or other stored state sits behind an output. */
export class StoredStateError extends BooleanEvalError {
  constructor(
    message: string,
    readonly kind?: string,
  ) {
    super(message);
  }
}

/** A bidirectional pin is on the board: it reads the net it drives, which no
 *  single evaluation pass can order, wherever it sits. */
export class BidirectionalPinError extends BooleanEvalError {}

export function refuseBidirectional(circuit: CompiledCircuit): void {
  for (const prim of circuit.primitives)
    if (
      getPrimitive(prim.kind)
        .pins(prim.params)
        .some((p) => p.dir === 'inout')
    )
      throw new BidirectionalPinError(
        `not purely combinational: ${prim.path} has a bidirectional pin`,
      );
}

/**
 * Throws when a stateful primitive feeds any of `nets`: its outputs depend on
 * history, so a row of input values does not determine them. Walks back from
 * the outputs and stops at the seeded table inputs.
 */
function refuseStoredState(
  circuit: CompiledCircuit,
  nets: readonly number[],
  seeded: ReadonlySet<number>,
): void {
  const seen = new Set<number>(nets);
  const queue = [...nets];
  while (queue.length > 0) {
    const net = queue.pop()!;
    for (const { prim: i } of circuit.drivers[net]!) {
      if (seeded.has(i)) continue;
      const prim = circuit.primitives[i]!;
      if (STATEFUL_KINDS.has(prim.kind))
        throw new StoredStateError(
          `not purely combinational: ${prim.path} stores state`,
          prim.kind,
        );
      for (const n of prim.inputs) {
        if (seen.has(n)) continue;
        seen.add(n);
        queue.push(n);
      }
    }
  }
}

export interface TruthTableOptions {
  /** Terminals seeded like inputs but held at one level on every row; not table variables. */
  held?: readonly { path: string; value: 0 | 1 }[];
  /** Seeded output net -> seeded net it complements each row: a cut flip-flop's qn follows its q. */
  complements?: ReadonlyMap<number, number>;
}

/**
 * Builds the full truth table for `outputPaths` as a function of `inputPaths`,
 * one row per assignment of 1-bit values to the inputs, MSB-first (row 0 =
 * all inputs 0, row 2^n-1 = all inputs 1).
 */
export function buildTruthTable(
  circuit: CompiledCircuit,
  inputPaths: readonly string[],
  outputPaths: readonly string[],
  options: TruthTableOptions = {},
): TruthTable {
  if (inputPaths.length === 0) throw new RangeError('truth table needs at least one input');
  if (inputPaths.length > MAX_TABLE_INPUTS)
    throw new RangeError(`truth table inputs ${inputPaths.length} exceeds max ${MAX_TABLE_INPUTS}`);
  refuseBidirectional(circuit);

  // A bare path must be 1-bit (a width-N net silently reading bit 0 is a
  // wrong answer with no error); `path[i]` addresses bit i of a wide terminal.
  const resolveCol = (p: string, resolve: typeof resolveInputNet, dir: string) => {
    const { base, bit } = parseBitPath(p);
    const net = resolve(circuit, base);
    const w = circuit.nets[net]!.width;
    if (bit === undefined) {
      if (w !== 1) throw new RangeError(`truth table ${dir} '${p}' is ${w}-bit, not 1-bit`);
      return { net, bit: 0 };
    }
    if (bit >= w) throw new RangeError(`truth table ${dir} '${p}' addresses bit ${bit} of ${w}`);
    return { net, bit };
  };
  const inputCols = inputPaths.map((p) => resolveCol(p, resolveInputNet, 'input'));
  const heldCols = (options.held ?? []).map((h) => ({
    ...resolveCol(h.path, resolveInputNet, 'input'),
    value: h.value,
  }));
  const outputCols = outputPaths.map((p) => resolveCol(p, resolveOutputNet, 'output'));
  // Seed exactly the primitives behind inputPaths (not just kind 'input'):
  // a toggle/button used as a table input must be driven by the row bits,
  // never evaluated from its own initial state. Pure-label terminals have no
  // primitive to skip; their net is driven directly below.
  const seeded = new Set(
    [...inputPaths, ...(options.held ?? []).map((h) => h.path)]
      .map((p) => circuit.pathToPrimitive.get(parseBitPath(p).base))
      .filter((i): i is number => i !== undefined),
  );
  refuseStoredState(
    circuit,
    outputCols.map((c) => c.net),
    seeded,
  );
  const rowCount = 2 ** inputPaths.length;
  const rows: BusValue[][] = [];

  for (let r = 0; r < rowCount; r++) {
    // Bit columns sharing one wide net accumulate into a single driven value;
    // bits of a seeded net not addressed by any column are held at 0.
    const acc = new Map<number, number>();
    for (const c of heldCols) acc.set(c.net, (acc.get(c.net) ?? 0) | (c.value << c.bit));
    inputCols.forEach((c, i) => {
      const bit = (r >> (inputPaths.length - 1 - i)) & 1;
      acc.set(c.net, (acc.get(c.net) ?? 0) | (bit << c.bit));
    });
    const driven = new Map<number, BusValue>();
    for (const [net, v] of acc) driven.set(net, bv.known(v, circuit.nets[net]!.width));
    for (const [out, from] of options.complements ?? []) {
      const v = driven.get(from);
      if (v) driven.set(out, bv.not(v, circuit.nets[out]!.width));
    }
    const resolved = evaluateNets(circuit, driven, seeded);
    rows.push(
      outputCols.map((c) => {
        const v = resolved.get(c.net) ?? bv.allZ(circuit.nets[c.net]!.width);
        return circuit.nets[c.net]!.width === 1 ? v : bv.slice(v, c.bit, 1);
      }),
    );
  }

  return { inputPaths, outputPaths, rows };
}

/**
 * Same function, inputs reordered: `order[i]` = original input index shown at
 * position i (a permutation). Row indices are re-derived so each new row's
 * MSB-first bits address the same input assignment (Analyze column reorder).
 */
export function permuteTableInputs(table: TruthTable, order: readonly number[]): TruthTable {
  const n = table.inputPaths.length;
  const sorted = [...order].sort((a, b) => a - b);
  if (sorted.length !== n || sorted.some((v, i) => v !== i))
    throw new RangeError('order must permute the inputs');
  const inputPaths = order.map((i) => table.inputPaths[i]!);
  const rows = table.rows.map((_, rNew) => {
    let rOld = 0;
    for (let i = 0; i < n; i++) if ((rNew >> (n - 1 - i)) & 1) rOld |= 1 << (n - 1 - order[i]!);
    return table.rows[rOld]!;
  });
  return { inputPaths, outputPaths: table.outputPaths, rows };
}

/** True if every row's outputs match exactly (same shape assumed). */
export function tablesEqual(a: TruthTable, b: TruthTable): boolean {
  return diffRows(a, b).length === 0;
}

/**
 * Row indices where `a` and `b` disagree. Tables must share row and output
 * count; a structural mismatch (different arity) is reported as every row
 * differing.
 */
export function diffRows(a: TruthTable, b: TruthTable): number[] {
  if (a.rows.length !== b.rows.length || a.outputPaths.length !== b.outputPaths.length)
    return a.rows.map((_, i) => i);
  const diffs: number[] = [];
  for (let r = 0; r < a.rows.length; r++) {
    const ra = a.rows[r]!;
    const rb = b.rows[r]!;
    if (ra.some((v, c) => !bv.equal(v, rb[c]!))) diffs.push(r);
  }
  return diffs;
}
