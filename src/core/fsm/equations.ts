// One-hot is read off the arrows, as the textbook does by inspection: its table would have a
// row per code, 2^16 for sixteen states.

import type { Expr } from '../boolean/expr';
import { minimalSop, minimizeSop, type Cube } from '../boolean/qm';
import { blockingReason, equationVarCount, machineChecks } from './check';
import { printCondition } from './condition';
import { encodeStates } from './encode';
import {
  compileConditions,
  inputCombos,
  matchingArrows,
  outputBitNames,
  outputValue,
} from './machine';
import type { Machine } from './types';

export interface Equation {
  lhs: string;
  expr: Expr;
  text: string;
  /** The cover search hit its budget, so this is the best found, not proven minimal. */
  notProven?: true;
  /** Present for table-minimized equations: what a K-map of this function shows. */
  table?: { vars: string[]; ones: number[]; dontCares: number[]; cover: Cube[] };
}

export type MachineEquations =
  | { ok: true; stateBits: string[]; next: Equation[]; outputs: Equation[] }
  | { ok: false; reason: string };

const lit = (name: string, positive: boolean): Expr =>
  positive ? { kind: 'var', name } : { kind: 'not', a: { kind: 'var', name } };

function product(factors: Expr[]): Expr {
  if (factors.length === 0) return { kind: 'const', value: 1 };
  return factors.length === 1 ? factors[0]! : { kind: 'and', args: factors };
}

function sum(terms: Expr[]): Expr {
  if (terms.length === 0) return { kind: 'const', value: 0 };
  return terms.length === 1 ? terms[0]! : { kind: 'or', args: terms };
}

function cubeFactors(vars: readonly string[], cube: Cube): Expr[] {
  const n = vars.length;
  return vars.flatMap((v, i) => {
    const bit = 1 << (n - 1 - i);
    return cube.mask & bit ? [] : [lit(v, (cube.value & bit) !== 0)];
  });
}

function minimized(lhs: string, vars: string[], ones: number[], dontCares: number[]): Equation {
  const { cover, exact } = minimizeSop(vars.length, ones, dontCares);
  const expr = sum(cover.map((c) => product(cubeFactors(vars, c))));
  const proven = exact ? {} : { notProven: true as const };
  return {
    lhs,
    expr,
    text: printCondition(expr, vars),
    table: { vars, ones, dontCares, cover },
    ...proven,
  };
}

export function machineEquations(m: Machine): MachineEquations {
  const blocked = blockingReason(machineChecks(m));
  if (blocked) return { ok: false, reason: blocked };
  const enc = encodeStates(m);
  if (!enc.ok) return { ok: false, reason: enc.errors[0]! };
  return m.encoding.kind === 'onehot' ? oneHot(m, enc.bits) : dense(m, enc.bits, enc.codes);
}

function dense(m: Machine, bits: string[], codes: Map<string, string>): MachineEquations {
  const tooMany = equationVarCount(bits.length, m.inputs.length);
  if (tooMany) return { ok: false, reason: tooMany };
  const compiled = compileConditions(m);
  const combos = inputCombos(m.inputs);
  const k = bits.length;
  const ni = m.inputs.length;
  const stateOfCode = new Map([...codes].map(([id, code]) => [code, id]));
  const outBits = outputBitNames(m);
  const nextOnes: number[][] = bits.map(() => []);
  const mealyOnes: number[][] = outBits.map(() => []);
  const rowDc: number[] = [];
  const mooreOnes: number[][] = outBits.map(() => []);
  const mooreDc: number[] = [];

  for (let c = 0; c < 1 << k; c++) {
    const id = stateOfCode.get(c.toString(2).padStart(k, '0'));
    if (id === undefined) {
      mooreDc.push(c);
      for (let x = 0; x < 1 << ni; x++) rowDc.push((c << ni) | x);
      continue;
    }
    const state = m.states.find((s) => s.id === id)!;
    outBits.forEach((ob, j) => {
      const width = m.outputs.find((o) => o.name === ob.output)!.width;
      if (outputValue(state.outputs, ob.output, width)[width - 1 - ob.bit] === '1')
        mooreOnes[j]!.push(c);
    });
    combos.forEach((values, x) => {
      const arrow = matchingArrows(m, compiled, id, values)[0]!;
      const next = codes.get(arrow.to)!;
      const row = (c << ni) | x;
      bits.forEach((_, j) => {
        if (next[j] === '1') nextOnes[j]!.push(row);
      });
      outBits.forEach((ob, j) => {
        const width = m.outputs.find((o) => o.name === ob.output)!.width;
        if (outputValue(arrow.outputs, ob.output, width)[width - 1 - ob.bit] === '1')
          mealyOnes[j]!.push(row);
      });
    });
  }
  const rowVars = [...bits, ...m.inputs];
  const next = bits.map((b, j) => minimized(`D${b.slice(1)}`, rowVars, nextOnes[j]!, rowDc));
  const outputs =
    m.type === 'moore'
      ? outBits.map((ob, j) => minimized(ob.name, bits, mooreOnes[j]!, mooreDc))
      : outBits.map((ob, j) => minimized(ob.name, rowVars, mealyOnes[j]!, rowDc));
  return { ok: true, stateBits: bits, next, outputs };
}

function oneHot(m: Machine, bits: string[]): MachineEquations {
  const compiled = compileConditions(m);
  const names = [...bits, ...m.inputs];
  const bitOf = (id: string): string => `Q${m.states.findIndex((s) => s.id === id)}`;
  /** The arrow's condition as minimal products, each ANDed with its source state's bit. */
  const arrowTerms = (arrowId: string, from: string): Expr[] => {
    const c = compiled.get(arrowId)!;
    if (!c.ok) return [];
    const ones = inputCombos(m.inputs).flatMap((values, x) =>
      matchingArrows(m, compiled, from, values).some((a) => a.id === arrowId) ? [x] : [],
    );
    return minimalSop(m.inputs.length, ones).map((cube) =>
      product([lit(bitOf(from), true), ...cubeFactors(m.inputs, cube)]),
    );
  };
  const equation = (lhs: string, terms: Expr[]): Equation => {
    const seen = new Set<string>();
    const unique = terms.filter((t) => {
      const key = printCondition(t, names);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const expr = sum(unique);
    return { lhs, expr, text: printCondition(expr, names) };
  };
  const next = [...m.states].reverse().map((s) => {
    const terms = m.arrows.filter((a) => a.to === s.id).flatMap((a) => arrowTerms(a.id, a.from));
    return equation(`D${bitOf(s.id).slice(1)}`, terms);
  });
  const outputs = outputBitNames(m).map((ob) => {
    const width = m.outputs.find((o) => o.name === ob.output)!.width;
    const high = (bitsOf: Record<string, string> | undefined) =>
      outputValue(bitsOf, ob.output, width)[width - 1 - ob.bit] === '1';
    const terms =
      m.type === 'moore'
        ? m.states.filter((s) => high(s.outputs)).map((s) => lit(bitOf(s.id), true))
        : m.arrows.filter((a) => high(a.outputs)).flatMap((a) => arrowTerms(a.id, a.from));
    return equation(ob.name, terms);
  });
  return { ok: true, stateBits: bits, next, outputs };
}
