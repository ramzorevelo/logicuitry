import { evalExpr, exprVars, printExpr, type Expr } from '../boolean/expr';
import { parseCondition } from './condition';
import { outputValue } from './machine';
import type { Machine, OutputBits } from './types';

const BASIS_A = 0x811c9dc5;
const BASIS_B = 0x9e3779b9;
const PRIME = 0x01000193;

function fnv1a(text: string, basis: number): number {
  let h = basis >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, PRIME) >>> 0;
  }
  return h;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const parts = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`);
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value);
}

/** A condition true or false for every input prints as that constant, so `A A'` hashes as `0`. */
function meaningText(e: Expr): string {
  const vars = exprVars(e);
  const first = evalExpr(e, new Map(vars.map((v) => [v, 0 as const])));
  for (let row = 1; row < 1 << vars.length; row++) {
    const env = new Map(vars.map((v, i) => [v, ((row >> i) & 1) as 0 | 1]));
    if (evalExpr(e, env) !== first) return printExpr(e);
  }
  return printExpr({ kind: 'const', value: first });
}

/** Identity of what the machine does: layout, names and ids are excluded so editing them
 *  never marks a generated circuit stale. */
export function machineHash(m: Machine): string {
  const index = new Map(m.states.map((s, i) => [s.id, i]));
  const at = (id: string): number => index.get(id) ?? -1;
  const normalize = (bits: OutputBits | undefined): Record<string, string> =>
    Object.fromEntries(m.outputs.map((o) => [o.name, outputValue(bits, o.name, o.width)]));
  const moore = m.type === 'moore';

  const arrows = m.arrows
    .map((a) => {
      const parsed = parseCondition(a.cond, m.inputs);
      return canonical({
        from: at(a.from),
        to: at(a.to),
        cond: parsed.ok ? meaningText(parsed.expr) : a.cond.trim(),
        outputs: moore ? undefined : normalize(a.outputs),
      });
    })
    .sort();

  const codes =
    m.encoding.kind === 'custom'
      ? m.states.map((s) => m.encoding.codes?.[s.id] ?? null)
      : undefined;

  const text = canonical({
    type: m.type,
    inputs: m.inputs,
    outputs: m.outputs.map((o) => ({ name: o.name, width: o.width })),
    states: m.states.map((s, i) => ({ i, outputs: moore ? normalize(s.outputs) : undefined })),
    arrows,
    reset: at(m.reset),
    encoding: { kind: m.encoding.kind, codes },
  });
  const hex = (n: number): string => n.toString(16).padStart(8, '0');
  return hex(fnv1a(text, BASIS_A)) + hex(fnv1a(text, BASIS_B));
}
