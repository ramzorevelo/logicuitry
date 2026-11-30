import type { CompiledCircuit } from '../model/compile';
import type { StateMachine } from '../model/types';
import * as bv from '../value/busValue';
import type { BusValue } from '../value/busValue';
import { recordBits, type StateBit } from './bitOrder';

/** One record's share of a board: its bits in record order and the outputs it alone drives. */
export interface MachinePart {
  record: StateMachine;
  bits: StateBit[];
  /** Indices into the board's output columns. */
  outputs: number[];
}

export type MachineSplit =
  | { parts: MachinePart[]; reason: null }
  | { parts: null; reason: string | null };

const ONE_MACHINE = 'so the board is analysed as one machine';

/** Product-code positions (MSB first) of `bits` within `all`. */
function positions(all: readonly StateBit[], bits: readonly StateBit[]): number[] {
  return bits.map((b) => all.indexOf(b));
}

/** Product code with only the bits at `keep` (positions) left set. */
function maskOf(width: number, keep: readonly number[]): number {
  return keep.reduce((m, p) => m | (1 << (width - 1 - p)), 0);
}

/** Bits at `pos` of a product-width value, as a machine-width value MSB first. */
function pick(value: BusValue, width: number, pos: readonly number[]): BusValue {
  return bv.concat(
    pos.map((p) => ({ value: bv.slice(value, width - 1 - p, 1), width: 1 })).reverse(),
  );
}

/** Does `f(code)` stay the same with the bits outside `keep` cleared? */
function onlyReads(
  codes: number,
  rows: number,
  keepMask: number,
  equalAt: (code: number, cleared: number, row: number) => boolean,
): boolean {
  for (let code = 0; code < codes; code++)
    for (let row = 0; row < rows; row++) if (!equalAt(code, code & keepMask, row)) return false;
  return true;
}

/**
 * Splits the board into one machine per encoding record when the records
 * divide the state bits into disjoint sets, no set's next state reads another
 * set's bits, and no output reads two sets. Otherwise the board is one machine
 * and `reason` says why (null when there was no split to try).
 * SPEC: an output that reads no state bit goes with the first record.
 */
export function splitMachines(
  circuit: CompiledCircuit,
  bits: readonly StateBit[],
  records: readonly StateMachine[],
  next: readonly (readonly BusValue[])[],
  outputTable: readonly (readonly (readonly BusValue[])[])[],
  outputNames: readonly string[],
): MachineSplit {
  if (records.length < 2) return { parts: null, reason: null };
  const resolved = records.map((r) => recordBits(circuit, bits, r));
  if (resolved.some((r) => r?.length === bits.length)) return { parts: null, reason: null };
  const covered = resolved.flatMap((r) => r ?? []);
  if (
    resolved.includes(null) ||
    covered.length !== bits.length ||
    new Set(covered).size !== bits.length
  )
    return {
      parts: null,
      reason: `The encoding records do not divide the flip-flops into separate sets, ${ONE_MACHINE}`,
    };

  const width = bits.length;
  const codes = next.length;
  const rows = next[0]!.length;
  const sets = resolved.map((r) => positions(bits, r!));
  const masks = sets.map((pos) => maskOf(width, pos));
  const full = (1 << width) - 1;

  for (let i = 0; i < sets.length; i++)
    for (let j = 0; j < sets.length; j++) {
      if (i === j) continue;
      const reads = !onlyReads(codes, rows, full & ~masks[j]!, (code, cleared, row) =>
        bv.equal(
          pick(next[code]![row]!, width, sets[i]!),
          pick(next[cleared]![row]!, width, sets[i]!),
        ),
      );
      if (reads)
        return {
          parts: null,
          reason: `The next state of ${records[i]!.name} reads the state of ${records[j]!.name}, ${ONE_MACHINE}`,
        };
    }

  const owners = outputNames.map((_, o) =>
    sets
      .map((_, j) => j)
      .filter(
        (j) =>
          !onlyReads(codes, rows, full & ~masks[j]!, (code, cleared, row) =>
            bv.equal(outputTable[code]![row]![o]!, outputTable[cleared]![row]![o]!),
          ),
      ),
  );
  const shared = owners.findIndex((o) => o.length > 1);
  if (shared >= 0) {
    const [a, b] = owners[shared]!;
    return {
      parts: null,
      reason: `${outputNames[shared]} reads the state of both ${records[a!]!.name} and ${records[b!]!.name}, ${ONE_MACHINE}`,
    };
  }
  const parts = records.map((record, j) => ({
    record,
    bits: resolved[j]!,
    outputs: owners.flatMap((o, k) => ((o[0] ?? 0) === j ? [k] : [])),
  }));
  return { parts, reason: null };
}

/** A part's own tables, read off the board's product tables with the other bits at 0. */
export function projectPart(
  all: readonly StateBit[],
  part: MachinePart,
  next: readonly (readonly BusValue[])[],
  outputTable: readonly (readonly (readonly BusValue[])[])[],
): { next: BusValue[][]; outputTable: BusValue[][][] } {
  const width = all.length;
  const pos = positions(all, part.bits);
  const productCode = (code: number) =>
    pos.reduce((acc, p, j) => acc | (((code >> (pos.length - 1 - j)) & 1) << (width - 1 - p)), 0);
  const codes = Array.from({ length: 2 ** pos.length }, (_, c) => productCode(c));
  return {
    next: codes.map((p) => next[p]!.map((v) => pick(v, width, pos))),
    outputTable: codes.map((p) => outputTable[p]!.map((row) => part.outputs.map((o) => row[o]!))),
  };
}
