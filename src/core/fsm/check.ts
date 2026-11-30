// What the Checks tab lists. Missing and overlapping arrows make the next state undefined, so
// they block equations and Generate; the rest only warn.

import { encodeStates } from './encode';
import {
  compileConditions,
  describeInputs,
  inputCombos,
  matchingArrows,
  stateName,
} from './machine';
import { MAX_EQUATION_VARS, type Machine } from './types';

export type MachineCheckKind = 'parse' | 'missing' | 'overlap' | 'unreachable' | 'codes' | 'limit';

export interface MachineCheck {
  kind: MachineCheckKind;
  text: string;
  stateId?: string;
  arrowId?: string;
}

const BLOCKING: ReadonlySet<MachineCheckKind> = new Set(['parse', 'missing', 'overlap', 'codes']);

export function machineChecks(m: Machine): MachineCheck[] {
  const out: MachineCheck[] = [];
  const compiled = compileConditions(m);
  for (const a of m.arrows) {
    const c = compiled.get(a.id)!;
    if (!c.ok)
      out.push({
        kind: 'parse',
        arrowId: a.id,
        stateId: a.from,
        text: `${stateName(m, a.from)} to ${stateName(m, a.to)}: ${c.error}`,
      });
  }
  const combos = inputCombos(m.inputs);
  for (const s of m.states) {
    for (const values of combos) {
      const hits = matchingArrows(m, compiled, s.id, values);
      const when = m.inputs.length ? ` when ${describeInputs(m.inputs, values)}` : '';
      if (hits.length === 0)
        out.push({ kind: 'missing', stateId: s.id, text: `${s.name}: no arrow${when}` });
      else if (hits.length > 1) {
        const targets = hits.map((a) => stateName(m, a.to)).join(' and ');
        out.push({
          kind: 'overlap',
          stateId: s.id,
          text: `${s.name}: ${targets} both match${when}`,
        });
      }
    }
  }
  for (const id of unreachable(m, compiled))
    out.push({
      kind: 'unreachable',
      stateId: id,
      text: `${stateName(m, id)} cannot be reached from ${stateName(m, m.reset)}`,
    });
  const enc = encodeStates(m);
  if (!enc.ok) for (const e of enc.errors) out.push({ kind: 'codes', text: e });
  else if (m.encoding.kind !== 'onehot') {
    const tooMany = equationVarCount(enc.bits.length, m.inputs.length);
    if (tooMany) out.push({ kind: 'limit', text: tooMany });
  }
  return out;
}

function unreachable(m: Machine, compiled: ReturnType<typeof compileConditions>): string[] {
  const combos = inputCombos(m.inputs);
  const seen = new Set([m.reset]);
  const queue = [m.reset];
  while (queue.length) {
    const s = queue.shift()!;
    for (const values of combos)
      for (const a of matchingArrows(m, compiled, s, values))
        if (!seen.has(a.to)) {
          seen.add(a.to);
          queue.push(a.to);
        }
  }
  return m.states.filter((s) => !seen.has(s.id)).map((s) => s.id);
}

/** Why the next state is undefined, or null when every state has exactly one way out. */
export function blockingReason(checks: readonly MachineCheck[]): string | null {
  const first = checks.find((c) => BLOCKING.has(c.kind));
  return first ? `Fix the Checks first: ${first.text}` : null;
}

/** Variables a table-based encoding minimizes over, or a message when that passes the cap. */
export function equationVarCount(stateBits: number, inputs: number): string | null {
  const total = stateBits + inputs;
  return total > MAX_EQUATION_VARS
    ? `${stateBits} state bits and ${inputs} inputs make ${total} variables; at most ${MAX_EQUATION_VARS} can be minimized. Use one-hot, or fewer inputs.`
    : null;
}
