// One clock edge by hand. A refused edge leaves the state alone: an undefined next state is a
// design error to show, not an X to propagate.

import {
  compileConditions,
  describeInputs,
  matchingArrows,
  outputValue,
  stateName,
  type InputValues,
} from './machine';
import type { Machine, OutputBits } from './types';

export type StepResult =
  | { ok: true; next: string; arrowId: string }
  | { ok: false; reason: string };

export function stepMachine(m: Machine, stateId: string, values: InputValues): StepResult {
  const hits = matchingArrows(m, compileConditions(m), stateId, values);
  const name = stateName(m, stateId);
  const when = m.inputs.length ? ` for ${describeInputs(m.inputs, values)}` : '';
  if (hits.length === 0) return { ok: false, reason: `${name} has no arrow${when}.` };
  if (hits.length > 1)
    return { ok: false, reason: `${name} has ${hits.length} matching arrows${when}.` };
  return { ok: true, next: hits[0]!.to, arrowId: hits[0]!.id };
}

/** Outputs now: Moore from the state, Mealy from the one arrow the inputs select (null when
 *  none or several match, since the output is then undefined). */
export function outputsNow(m: Machine, stateId: string, values: InputValues): OutputBits | null {
  let source: OutputBits | undefined;
  if (m.type === 'moore') source = m.states.find((s) => s.id === stateId)?.outputs;
  else {
    const hits = matchingArrows(m, compileConditions(m), stateId, values);
    if (hits.length !== 1) return null;
    source = hits[0]!.outputs;
  }
  return Object.fromEntries(m.outputs.map((o) => [o.name, outputValue(source, o.name, o.width)]));
}
