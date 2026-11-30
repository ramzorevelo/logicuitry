// Shared reads over a Machine: compiled conditions, input combinations, output bits.

import { evalExpr, type Expr } from '../boolean/expr';
import { parseCondition, type ConditionResult } from './condition';
import type { Machine, MachineArrow, OutputBits } from './types';

export type InputValues = Readonly<Record<string, 0 | 1>>;

export function compileConditions(m: Machine): Map<string, ConditionResult> {
  return new Map(m.arrows.map((a) => [a.id, parseCondition(a.cond, m.inputs)]));
}

/** Every assignment of the inputs, row order: first input is the MSB. */
export function inputCombos(inputs: readonly string[]): InputValues[] {
  return Array.from({ length: 1 << inputs.length }, (_, k) =>
    Object.fromEntries(inputs.map((v, i) => [v, ((k >> (inputs.length - 1 - i)) & 1) as 0 | 1])),
  );
}

export function evalCondition(expr: Expr, values: InputValues): boolean {
  return evalExpr(expr, new Map(Object.entries(values))) === 1;
}

/** The arrows out of `stateId` whose condition holds; unparsable conditions never hold. */
export function matchingArrows(
  m: Machine,
  compiled: ReadonlyMap<string, ConditionResult>,
  stateId: string,
  values: InputValues,
): MachineArrow[] {
  return m.arrows.filter((a) => {
    if (a.from !== stateId) return false;
    const c = compiled.get(a.id);
    return c?.ok === true && evalCondition(c.expr, values);
  });
}

/** `bits` for `name`, all zeros when absent. */
export function outputValue(bits: OutputBits | undefined, name: string, width: number): string {
  return bits?.[name] ?? '0'.repeat(width);
}

/** "TA=0 TB=1", in input order, for messages. */
export function describeInputs(inputs: readonly string[], values: InputValues): string {
  return inputs.map((v) => `${v}=${values[v]}`).join(' ');
}

export function stateName(m: Machine, id: string): string {
  return m.states.find((s) => s.id === id)?.name ?? id;
}

/** Output bit names, MSB first: `LA1`, `LA0`; a 1-bit output keeps its bare name. */
export function outputBitNames(m: Machine): { output: string; bit: number; name: string }[] {
  return m.outputs.flatMap((o) =>
    Array.from({ length: o.width }, (_, k) => {
      const bit = o.width - 1 - k;
      return { output: o.name, bit, name: o.width === 1 ? o.name : `${o.name}${bit}` };
    }),
  );
}
