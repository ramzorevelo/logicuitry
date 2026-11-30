// Pure reads behind the States inspector and dock, kept out of the components so they test
// without a DOM.

import {
  buildKmap,
  MAX_KMAP_INPUTS,
  MIN_KMAP_INPUTS,
  type KmapGrid,
} from '../../core/boolean/kmap';
import { cubeMinterms } from '../../core/boolean/qm';
import type { TruthTable } from '../../core/boolean/truthTable';
import { parseArrowLabel, parseCondition, printCondition } from '../../core/fsm/condition';
import { denseWidth } from '../../core/fsm/encode';
import type { Equation } from '../../core/fsm/equations';
import type { StateTableRow } from '../../core/fsm/table';
import type { Machine } from '../../core/fsm/types';
import { known } from '../../core/value/busValue';

/** A refused Remove shows beside its button only while the canvas notice still carries it, so
 *  both clear together: on the next press, edit, undo or tab switch. */
export function shownRefusal(refusal: string | null, notice: string | null): string | null {
  return refusal !== null && refusal === notice ? refusal : null;
}

/** The inline message for a bits field while it is typed; matches the edit op's refusal. */
export function bitsFieldError(output: string, width: number, text: string): string | null {
  return new RegExp(`^[01]{${width}}$`).test(text)
    ? null
    : `${output} takes ${width} bit${width > 1 ? 's' : ''} of 0 or 1`;
}

/** A table row's input pattern holds the current inputs; X matches either value. */
export function rowMatchesInputs(
  pattern: string,
  inputs: readonly string[],
  values: Readonly<Record<string, 0 | 1>>,
): boolean {
  return inputs.every((name, i) => {
    const c = pattern[i];
    return c === 'X' || c === String(values[name] ?? 0);
  });
}

export function isCurrentRow(
  row: StateTableRow,
  current: string,
  inputs: readonly string[],
  values: Readonly<Record<string, 0 | 1>>,
): boolean {
  return row.stateId === current && rowMatchesInputs(row.inputs, inputs, values);
}

/** Why each custom code is wrong, by state id; states with a good code are absent. Width is
 *  judged against the most common width, so one stray code is the one flagged. */
export function customCodeFlags(m: Machine): Record<string, string> {
  const codes = m.encoding.codes ?? {};
  const flags: Record<string, string> = {};
  const counts = new Map<number, number>();
  for (const s of m.states) {
    const c = codes[s.id];
    if (c !== undefined && /^[01]+$/.test(c)) counts.set(c.length, (counts.get(c.length) ?? 0) + 1);
  }
  const [width] = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [0];
  const minWidth = denseWidth(m.states.length);
  const owner = new Map<string, string>();
  for (const s of m.states) {
    const c = codes[s.id];
    if (c === undefined || !/^[01]+$/.test(c)) flags[s.id] = 'No code';
    else if (c.length !== width) flags[s.id] = `Not ${width} bits`;
    else if (c.length < minWidth) flags[s.id] = `At least ${minWidth} bits`;
    else if (owner.has(c)) flags[s.id] = `Same as ${owner.get(c)}`;
    else owner.set(c, s.name);
  }
  return flags;
}

export interface EquationKmap {
  grid: KmapGrid;
  /** Each product term of the cover as its minterms. */
  groups: number[][];
}

/** The K-map of a table-minimized equation, or null when it has none to draw (one-hot, or
 *  outside 2..4 variables). */
export function equationKmap(eq: Equation): EquationKmap | null {
  const t = eq.table;
  if (!t) return null;
  const n = t.vars.length;
  if (n < MIN_KMAP_INPUTS || n > MAX_KMAP_INPUTS) return null;
  const ones = new Set(t.ones);
  const table: TruthTable = {
    inputPaths: t.vars,
    outputPaths: [eq.lhs],
    rows: Array.from({ length: 1 << n }, (_, k) => [known(ones.has(k) ? 1 : 0, 1)]),
  };
  return {
    grid: buildKmap(table, 0, undefined, new Set(t.dontCares)),
    groups: t.cover.map((c) => cubeMinterms(n, c)),
  };
}

/** Why there is no K-map for an equation, for the note in its place. */
export function noKmapReason(eq: Equation): string {
  if (!eq.table)
    return 'One-hot equations are read off the arrows into each state, so there is no K-map.';
  const n = eq.table.vars.length;
  return `${eq.lhs} has ${n} variable${n === 1 ? '' : 's'}; the K-map is drawn for 2 to 4.`;
}

/** Keys a focused panel control keeps from the workbench's window shortcuts: text fields keep
 *  what they type, and Space on a button is only that button's click. Ctrl/Meta combos (save,
 *  undo outside a field) still reach the workbench. */
export function panelKeepsKey(
  tagName: string | undefined,
  key: string,
  mods: { ctrlKey: boolean; metaKey: boolean; altKey: boolean },
): boolean {
  if (mods.ctrlKey || mods.metaKey || mods.altKey) return false;
  const tag = tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')
    return key.length === 1 || key === 'Delete' || key === 'Backspace';
  if (tag === 'BUTTON') return key === ' ';
  return false;
}

/** What a typed arrow label means in the course notation (`A' · Y=0`, `always`), or why it
 *  cannot be read. Shared by the canvas box and the Inspector so they never disagree. */
export function arrowLabelMeaning(
  m: Machine,
  text: string,
): { ok: true; meaning: string } | { ok: false; error: string } {
  const r = parseArrowLabel(text, m);
  if (!r.ok) return { ok: false, error: r.error };
  const c = parseCondition(r.cond, m.inputs);
  if (!c.ok) return { ok: false, error: c.error };
  const cond = r.cond.trim() === '' ? 'always' : printCondition(c.expr, m.inputs);
  const outs = r.outputs
    ? ` · ${m.outputs.map((o) => `${o.name}=${r.outputs![o.name] ?? ''}`).join(' ')}`
    : '';
  return { ok: true, meaning: `${cond}${outs}` };
}
