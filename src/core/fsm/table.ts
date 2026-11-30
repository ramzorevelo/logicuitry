// State transition and output tables: one row per state and input combination, or compact
// rows whose X inputs merge combinations with the same next state and outputs.

import { minimalSop, type Cube } from '../boolean/qm';
import { encodeStates } from './encode';
import { compileConditions, inputCombos, matchingArrows, outputValue } from './machine';
import { MAX_EQUATION_VARS, type Machine } from './types';

export type NextCell =
  | { kind: 'state'; id: string }
  /** No arrow, or several, match: the machine is incomplete there. */
  | { kind: 'none' }
  | { kind: 'many' }
  /** An unused code's row, free for minimization. */
  | { kind: 'dc' };

export interface StateTableRow {
  /** Null on an unused code's row. */
  stateId: string | null;
  /** The state's code; empty when the encoding is invalid. */
  code: string;
  /** One char per input, in input order: 0, 1 or X. */
  inputs: string;
  next: NextCell;
  /** Mealy only: output bits per output, in output order; null where undefined. */
  outputs: string[] | null;
}

export interface OutputTableRow {
  stateId: string;
  code: string;
  outputs: string[];
}

interface Cell {
  next: NextCell;
  outputs: string[] | null;
}

function cellAt(
  m: Machine,
  compiled: ReturnType<typeof compileConditions>,
  stateId: string,
  values: ReturnType<typeof inputCombos>[number],
): Cell {
  const hits = matchingArrows(m, compiled, stateId, values);
  if (hits.length !== 1)
    return {
      next: { kind: hits.length ? 'many' : 'none' },
      outputs: null,
    };
  const a = hits[0]!;
  return {
    next: { kind: 'state', id: a.to },
    outputs:
      m.type === 'mealy' ? m.outputs.map((o) => outputValue(a.outputs, o.name, o.width)) : null,
  };
}

const cellKey = (c: Cell): string => JSON.stringify(c);

function pattern(n: number, cube: Cube): string {
  let s = '';
  for (let i = 0; i < n; i++) {
    const bit = 1 << (n - 1 - i);
    s += cube.mask & bit ? 'X' : cube.value & bit ? '1' : '0';
  }
  return s;
}

export interface TableOptions {
  compact?: boolean;
  /** Include a don't-care row for each unused code (dense encodings only). */
  unusedCodes?: boolean;
}

export function stateTable(m: Machine, opts: TableOptions = {}): StateTableRow[] {
  const compiled = compileConditions(m);
  const combos = inputCombos(m.inputs);
  const enc = encodeStates(m);
  const codeOf = (id: string): string => (enc.ok ? enc.codes.get(id)! : '');
  const n = m.inputs.length;
  const bits = (k: number): string => (n ? k.toString(2).padStart(n, '0') : '');
  const rows: StateTableRow[] = [];
  for (const s of m.states) {
    const cells = combos.map((values) => cellAt(m, compiled, s.id, values));
    if (!opts.compact) {
      cells.forEach((c, k) =>
        rows.push({ stateId: s.id, code: codeOf(s.id), inputs: bits(k), ...c }),
      );
      continue;
    }
    const groups = new Map<string, number[]>();
    cells.forEach((c, k) => {
      const key = cellKey(c);
      groups.set(key, [...(groups.get(key) ?? []), k]);
    });
    for (const [key, ks] of groups) {
      const cell = JSON.parse(key) as Cell;
      for (const cube of minimalSop(n, ks))
        rows.push({ stateId: s.id, code: codeOf(s.id), inputs: pattern(n, cube), ...cell });
    }
  }
  // Past the variable cap equations refuse anyway, and a 16-bit custom code has 65k unused rows.
  if (
    opts.unusedCodes &&
    enc.ok &&
    enc.bits.length + n <= MAX_EQUATION_VARS &&
    m.encoding.kind !== 'onehot'
  ) {
    const used = new Set(enc.codes.values());
    const width = enc.bits.length;
    for (let c = 0; c < 1 << width; c++) {
      const code = c.toString(2).padStart(width, '0');
      if (used.has(code)) continue;
      const free = { next: { kind: 'dc' } as const, outputs: null };
      if (opts.compact) rows.push({ stateId: null, code, inputs: 'X'.repeat(n), ...free });
      else combos.forEach((_, k) => rows.push({ stateId: null, code, inputs: bits(k), ...free }));
    }
  }
  return rows;
}

/** Moore's output table, one row per state. */
export function outputTable(m: Machine): OutputTableRow[] {
  const enc = encodeStates(m);
  return m.states.map((s) => ({
    stateId: s.id,
    code: enc.ok ? enc.codes.get(s.id)! : '',
    outputs: m.outputs.map((o) => outputValue(s.outputs, o.name, o.width)),
  }));
}
