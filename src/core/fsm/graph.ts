import {
  implicantTerm,
  MAX_KMAP_INPUTS,
  minimalCover,
  type ImplicantLiteral,
} from '../boolean/kmap';
import type { TruthTable } from '../boolean/truthTable';
import * as bv from '../value/busValue';

/**
 * When an edge is taken, over the inputs (MSB first). `minimal` is the K-map
 * minimum SOP; past the K-map's variable cap it is `canonical`, one full
 * product per row.
 */
export interface EdgeCondition {
  /** Input rows taking the edge, ascending. */
  rows: number[];
  form: 'always' | 'minimal' | 'canonical';
  /** Sum of products; empty for `always`. */
  terms: ImplicantLiteral[][];
}

export interface Transition {
  from: number;
  to: number;
  condition: EdgeCondition;
}

function minterm(inputs: readonly string[], row: number): ImplicantLiteral[] {
  return inputs.map((name, i) => ({
    var: name,
    negated: ((row >> (inputs.length - 1 - i)) & 1) === 0,
  }));
}

export function conditionOf(rows: readonly number[], inputs: readonly string[]): EdgeCondition {
  const sorted = [...rows].sort((a, b) => a - b);
  if (sorted.length === 2 ** inputs.length) return { rows: sorted, form: 'always', terms: [] };
  if (inputs.length > MAX_KMAP_INPUTS)
    return { rows: sorted, form: 'canonical', terms: sorted.map((r) => minterm(inputs, r)) };
  if (inputs.length === 1)
    return { rows: sorted, form: 'minimal', terms: [minterm(inputs, sorted[0]!)] };
  const taken = new Set(sorted);
  const table: TruthTable = {
    inputPaths: inputs,
    outputPaths: ['edge'],
    rows: Array.from({ length: 2 ** inputs.length }, (_, r) => [bv.known(taken.has(r) ? 1 : 0, 1)]),
  };
  const terms = minimalCover(table, 0).map((group) => implicantTerm(table, group));
  return { rows: sorted, form: 'minimal', terms };
}

/**
 * One edge per (from, to) pair with a known next code, self-loops included,
 * sorted by from then to. `next[code][row]` is null where a next-state bit is X or Z.
 */
export function transitionsOf(
  next: readonly (readonly (number | null)[])[],
  inputs: readonly string[],
): Transition[] {
  const out: Transition[] = [];
  next.forEach((rows, from) => {
    const byTarget = new Map<number, number[]>();
    rows.forEach((to, row) => {
      if (to === null) return;
      byTarget.set(to, [...(byTarget.get(to) ?? []), row]);
    });
    const targets = [...byTarget.keys()].sort((a, b) => a - b);
    for (const to of targets)
      out.push({ from, to, condition: conditionOf(byTarget.get(to)!, inputs) });
  });
  return out;
}

/** Codes reachable from `start` over the transitions, ascending. */
export function reachableFrom(start: number, transitions: readonly Transition[]): number[] {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    const from = queue.shift()!;
    for (const t of transitions)
      if (t.from === from && !seen.has(t.to)) {
        seen.add(t.to);
        queue.push(t.to);
      }
  }
  return [...seen].sort((a, b) => a - b);
}
