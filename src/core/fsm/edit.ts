// Pure edits for the States workbench. Each returns a new machine or a refusal the UI shows;
// the store keeps whole snapshots for undo, so no edit needs an inverse.

import {
  appendBitColumn,
  bitColumnIsDontCare,
  conditionInputs,
  constantCondition,
  dropBitColumn,
  isBitString,
  parseArrowLabel,
  renameInputInCondition,
} from './condition';
import { MAX_CODE_WIDTH, seedCustomCodes } from './encode';
import { outputValue } from './machine';
import { nextId, nextStateName, signalNameError, signalSetError, stateNameError } from './names';
import {
  MAX_INPUTS,
  MAX_OUTPUT_WIDTH,
  MAX_OUTPUTS,
  MAX_STATES,
  STATE_RADIUS,
  type ArrowOutputStyle,
  type EncodingKind,
  type Machine,
  type MachineArrow,
  type MachineType,
  type OutputBits,
} from './types';

export type EditResult =
  | { ok: true; machine: Machine; id?: string; notice?: string }
  | { ok: false; error: string };

const done = (machine: Machine, extra: { id?: string; notice?: string } = {}): EditResult => ({
  ok: true,
  machine,
  ...extra,
});
const refuse = (error: string): EditResult => ({ ok: false, error });

const zeros = (m: Machine): OutputBits =>
  Object.fromEntries(m.outputs.map((o) => [o.name, '0'.repeat(o.width)]));

const signalNames = (m: Machine): string[] => [...m.inputs, ...m.outputs.map((o) => o.name)];

/** Refuses a signal edit whose result puts one name on the board twice (a wide output's bits
 *  count: outputs LA[1:0] and LA1 would both label an LED `LA1`). */
function signalsChecked(next: Machine): EditResult {
  const clash = signalSetError(next.inputs, next.outputs);
  return clash ? refuse(clash) : done(next);
}

const widthError = (width: number): string | null =>
  Number.isInteger(width) && width >= 1 && width <= MAX_OUTPUT_WIDTH
    ? null
    : `An output has 1 to ${MAX_OUTPUT_WIDTH} bits`;

export function blankMachine(type: MachineType, id: string, name: string): Machine {
  const outputs = [{ name: 'Y', width: 1 }];
  return {
    format: 'lcir.fsm',
    formatVersion: 2,
    id,
    name,
    type,
    inputs: ['A'],
    outputs,
    states: [
      {
        id: 's0',
        name: 'S0',
        x: 160,
        y: 160,
        ...(type === 'moore' ? { outputs: { Y: '0' } } : {}),
      },
    ],
    arrows: [],
    reset: 's0',
    encoding: { kind: 'binary' },
  };
}

export function renameMachine(m: Machine, name: string): EditResult {
  const trimmed = name.trim();
  return trimmed ? done({ ...m, name: trimmed }) : refuse('The machine needs a name');
}

export function addState(m: Machine, x: number, y: number): EditResult {
  if (m.states.length >= MAX_STATES) return refuse(`A machine has at most ${MAX_STATES} states`);
  const id = nextId(
    's',
    m.states.map((s) => s.id),
  );
  const name = nextStateName(m.states.map((s) => s.name));
  const state = { id, name, x, y, ...(m.type === 'moore' ? { outputs: zeros(m) } : {}) };
  return done({ ...m, states: [...m.states, state] }, { id });
}

export function moveState(m: Machine, id: string, x: number, y: number): EditResult {
  return done({ ...m, states: m.states.map((s) => (s.id === id ? { ...s, x, y } : s)) });
}

export function renameState(m: Machine, id: string, name: string): EditResult {
  const others = m.states.filter((s) => s.id !== id).map((s) => s.name);
  const error = stateNameError(name, others);
  if (error) return refuse(error);
  return done({
    ...m,
    states: m.states.map((s) => (s.id === id ? { ...s, name: name.trim() } : s)),
  });
}

export function setReset(m: Machine, id: string): EditResult {
  return m.states.some((s) => s.id === id) ? done({ ...m, reset: id }) : refuse('No such state');
}

/** Deletes states (with every arrow touching them) and arrows. The last state stays; a deleted
 *  reset hands reset to the first state left. */
export function deleteItems(
  m: Machine,
  stateIds: readonly string[],
  arrowIds: readonly string[],
): EditResult {
  const goneStates = new Set(stateIds);
  const states = m.states.filter((s) => !goneStates.has(s.id));
  if (states.length === 0) return refuse('A machine keeps at least one state');
  const goneArrows = new Set(arrowIds);
  const arrows = m.arrows.filter(
    (a) => !goneArrows.has(a.id) && !goneStates.has(a.from) && !goneStates.has(a.to),
  );
  const codes = m.encoding.codes
    ? Object.fromEntries(Object.entries(m.encoding.codes).filter(([id]) => !goneStates.has(id)))
    : undefined;
  const encoding = codes ? { ...m.encoding, codes } : m.encoding;
  const next = { ...m, states, arrows, encoding };
  if (!goneStates.has(m.reset)) return done(next);
  const reset = states[0]!;
  return done({ ...next, reset: reset.id }, { notice: `${reset.name} is now the reset state` });
}

export function addArrow(m: Machine, from: string, to: string): EditResult {
  if (!m.states.some((s) => s.id === from) || !m.states.some((s) => s.id === to))
    return refuse('An arrow joins two states');
  const id = nextId(
    'a',
    m.arrows.map((a) => a.id),
  );
  const arrow: MachineArrow = {
    id,
    from,
    to,
    cond: '',
    ...(m.type === 'mealy' ? { outputs: zeros(m) } : {}),
    ...(from === to ? { loopAngle: freeLoopAngle(m, from) } : {}),
  };
  return done({ ...m, arrows: [...m.arrows, arrow] }, { id });
}

/** A state above counts only as a neighbour in the same column: one a grid row or two up, not one
 *  at the far top of a tall diagram. */
const LOOP_CLEARANCE = 6 * STATE_RADIUS;

function stateAbove(m: Machine, stateId: string): boolean {
  const s = m.states.find((x) => x.id === stateId);
  if (!s) return false;
  return m.states.some(
    (o) =>
      o.id !== stateId &&
      o.y < s.y &&
      s.y - o.y < LOOP_CLEARANCE &&
      Math.abs(o.x - s.x) < 2 * STATE_RADIUS,
  );
}

/** Up first (down when a state sits above), then round the clock, skipping angles another loop
 *  on the state already holds. */
function freeLoopAngle(m: Machine, stateId: string, exceptArrow?: string): number {
  const taken = new Set(
    m.arrows
      .filter((a) => a.id !== exceptArrow && a.from === stateId && a.to === stateId)
      .map((a) => a.loopAngle ?? 270),
  );
  const order = stateAbove(m, stateId) ? [90, 270, 0, 180] : [270, 90, 0, 180];
  return order.find((a) => !taken.has(a)) ?? order[0]!;
}

function updateArrow(m: Machine, id: string, patch: Partial<MachineArrow>): EditResult {
  return done({ ...m, arrows: m.arrows.map((a) => (a.id === id ? { ...a, ...patch } : a)) });
}

function replaceArrow(m: Machine, next: MachineArrow): Machine {
  return { ...m, arrows: m.arrows.map((a) => (a.id === next.id ? next : a)) };
}

export const setCondition = (m: Machine, id: string, cond: string): EditResult =>
  updateArrow(m, id, { cond });

const sameOutputs = (m: Machine, a: OutputBits | undefined, b: OutputBits | undefined): boolean =>
  m.outputs.every((o) => outputValue(a, o.name, o.width) === outputValue(b, o.name, o.width));

/** Commits a label typed on the canvas. `cond/bits` also sets a Mealy arrow's outputs and flags it
 *  to draw them as bits; a label without `/` leaves the outputs and clears the flag. */
export function setArrowLabel(m: Machine, arrowId: string, text: string): EditResult {
  const arrow = m.arrows.find((a) => a.id === arrowId);
  if (!arrow) return refuse('No such arrow');
  const label = parseArrowLabel(text, m);
  if (!label.ok) return refuse(label.error);
  const outputs =
    label.outputs && !sameOutputs(m, arrow.outputs, label.outputs) ? label.outputs : arrow.outputs;
  if (
    label.cond === arrow.cond &&
    outputs === arrow.outputs &&
    label.bitsLabel === !!arrow.bitsLabel
  )
    return done(m);
  const next: MachineArrow = { ...arrow, cond: label.cond };
  if (outputs) next.outputs = outputs;
  if (label.bitsLabel) next.bitsLabel = true;
  else delete next.bitsLabel;
  return done(replaceArrow(m, next));
}

/** Moves one end of an arrow to another state. Bend belongs to a two-state arrow and the loop
 *  angle to a loop, so each is dropped when the arrow stops being that kind. */
export function reattachArrow(
  m: Machine,
  arrowId: string,
  end: 'from' | 'to',
  stateId: string,
): EditResult {
  const arrow = m.arrows.find((a) => a.id === arrowId);
  if (!arrow) return refuse('No such arrow');
  if (!m.states.some((s) => s.id === stateId)) return refuse('No such state');
  if (arrow[end] === stateId) return done(m);
  const next: MachineArrow =
    end === 'from' ? { ...arrow, from: stateId } : { ...arrow, to: stateId };
  const wasLoop = arrow.from === arrow.to;
  const isLoop = next.from === next.to;
  if (isLoop && !wasLoop) {
    delete next.bend;
    next.loopAngle = freeLoopAngle(m, stateId, arrowId);
  } else if (wasLoop && !isLoop) delete next.loopAngle;
  return done(replaceArrow(m, next));
}

export function setArrowOutputStyle(m: Machine, style: ArrowOutputStyle): EditResult {
  if (m.type !== 'mealy') return refuse('Only Mealy arrows carry outputs');
  if ((m.arrowOutputs ?? 'bits') === style) return done(m);
  return done({ ...m, arrowOutputs: style });
}
export const setBend = (m: Machine, id: string, bend: number): EditResult =>
  updateArrow(m, id, { bend });
export const setLoopAngle = (m: Machine, id: string, loopAngle: number): EditResult =>
  updateArrow(m, id, { loopAngle });

function bitsError(m: Machine, output: string, bits: string): string | null {
  const o = m.outputs.find((x) => x.name === output);
  if (!o) return `No output ${output}`;
  return new RegExp(`^[01]{${o.width}}$`).test(bits)
    ? null
    : `${output} takes ${o.width} bit${o.width > 1 ? 's' : ''} of 0 or 1`;
}

export function setStateOutput(m: Machine, id: string, output: string, bits: string): EditResult {
  const error = bitsError(m, output, bits);
  if (error) return refuse(error);
  return done({
    ...m,
    states: m.states.map((s) =>
      s.id === id ? { ...s, outputs: { ...s.outputs, [output]: bits } } : s,
    ),
  });
}

export function setArrowOutput(m: Machine, id: string, output: string, bits: string): EditResult {
  const error = bitsError(m, output, bits);
  if (error) return refuse(error);
  const arrow = m.arrows.find((a) => a.id === id);
  return arrow
    ? updateArrow(m, id, { outputs: { ...arrow.outputs, [output]: bits } })
    : refuse('No such arrow');
}

export function addInput(m: Machine, name: string): EditResult {
  if (m.inputs.length >= MAX_INPUTS) return refuse(`A machine has at most ${MAX_INPUTS} inputs`);
  const error = signalNameError(name, signalNames(m));
  if (error) return refuse(error);
  const inputs = [...m.inputs, name];
  const arrows = m.arrows.map((a) =>
    isBitString(a.cond, m.inputs.length)
      ? { ...a, cond: appendBitColumn(a.cond) }
      : keepConstant(a, inputs),
  );
  return signalsChecked({ ...m, inputs, arrows });
}

/** On a one-input machine a bare `0` / `1` reads as the input, so a constant (not a bit string
 *  before the edit) is respelled when the edit leaves one input. */
function keepConstant(a: MachineArrow, inputs: readonly string[]): MachineArrow {
  const text = a.cond.trim();
  if (inputs.length !== 1 || (text !== '0' && text !== '1')) return a;
  return { ...a, cond: constantCondition(text === '1' ? 1 : 0, inputs) };
}

export function renameInput(m: Machine, from: string, to: string): EditResult {
  if (from === to) return done(m);
  const error = signalNameError(
    to,
    signalNames(m).filter((n) => n !== from),
  );
  if (error) return refuse(error);
  const inputs = m.inputs.map((n) => (n === from ? to : n));
  // Scanned with the old names: `to` may make a glued word read differently.
  const arrows = m.arrows.map((a) => ({
    ...a,
    cond: renameInputInCondition(a.cond, from, to, m.inputs),
  }));
  return signalsChecked({ ...m, inputs, arrows });
}

/** A bit string loses the input's column when every bit string has a don't-care there. */
export function removeInput(m: Machine, name: string): EditResult {
  const index = m.inputs.indexOf(name);
  if (index < 0) return done(m);
  const count = m.inputs.length;
  const users = m.arrows.filter((a) =>
    isBitString(a.cond, count)
      ? !bitColumnIsDontCare(a.cond, index)
      : (conditionInputs(a.cond, m.inputs)?.has(name) ?? false),
  );
  if (users.length) {
    const where = users
      .map((a) => {
        const from = m.states.find((s) => s.id === a.from)?.name ?? a.from;
        const to = m.states.find((s) => s.id === a.to)?.name ?? a.to;
        return `${from} to ${to}`;
      })
      .join(', ');
    return refuse(`${name} is used by ${where}`);
  }
  const inputs = m.inputs.filter((n) => n !== name);
  const arrows = m.arrows.map((a) =>
    isBitString(a.cond, count)
      ? { ...a, cond: dropBitColumn(a.cond, index) }
      : keepConstant(a, inputs),
  );
  return done({ ...m, inputs, arrows });
}

/** Applies `fn` to every state's and arrow's output record. */
function mapOutputBits(m: Machine, fn: (bits: OutputBits) => OutputBits): Machine {
  return {
    ...m,
    states: m.states.map((s) => (s.outputs ? { ...s, outputs: fn(s.outputs) } : s)),
    arrows: m.arrows.map((a) => (a.outputs ? { ...a, outputs: fn(a.outputs) } : a)),
  };
}

export function addOutput(m: Machine, name: string, width = 1): EditResult {
  if (m.outputs.length >= MAX_OUTPUTS)
    return refuse(`A machine has at most ${MAX_OUTPUTS} outputs`);
  const error = signalNameError(name, signalNames(m)) ?? widthError(width);
  if (error) return refuse(error);
  const zero = '0'.repeat(width);
  return signalsChecked(
    mapOutputBits({ ...m, outputs: [...m.outputs, { name, width }] }, (b) => ({
      ...b,
      [name]: zero,
    })),
  );
}

export function renameOutput(m: Machine, from: string, to: string): EditResult {
  if (from === to) return done(m);
  const error = signalNameError(
    to,
    signalNames(m).filter((n) => n !== from),
  );
  if (error) return refuse(error);
  const outputs = m.outputs.map((o) => (o.name === from ? { ...o, name: to } : o));
  return signalsChecked(
    mapOutputBits({ ...m, outputs }, (b) =>
      Object.fromEntries(Object.entries(b).map(([k, v]) => [k === from ? to : k, v])),
    ),
  );
}

export function removeOutput(m: Machine, name: string): EditResult {
  if (m.outputs.length <= 1) return refuse('A machine keeps at least one output');
  return done(
    mapOutputBits({ ...m, outputs: m.outputs.filter((o) => o.name !== name) }, (b) =>
      Object.fromEntries(Object.entries(b).filter(([k]) => k !== name)),
    ),
  );
}

/** Widening pads with 0 on the left and narrowing drops the high bits, so values keep their
 *  low-order meaning. */
export function setOutputWidth(m: Machine, name: string, width: number): EditResult {
  const badWidth = widthError(width);
  if (badWidth) return refuse(badWidth);
  const outputs = m.outputs.map((o) => (o.name === name ? { ...o, width } : o));
  const fit = (bits: string): string =>
    bits.length >= width ? bits.slice(bits.length - width) : bits.padStart(width, '0');
  return signalsChecked(
    mapOutputBits({ ...m, outputs }, (b) => (name in b ? { ...b, [name]: fit(b[name]!) } : b)),
  );
}

/** Moves a state one place in code order. */
export function moveStateOrder(m: Machine, id: string, delta: -1 | 1): EditResult {
  const i = m.states.findIndex((s) => s.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= m.states.length) return done(m);
  const states = [...m.states];
  [states[i], states[j]] = [states[j]!, states[i]!];
  return done({ ...m, states });
}

export function setEncoding(m: Machine, kind: EncodingKind): EditResult {
  if (kind !== 'custom') return done({ ...m, encoding: { kind } });
  return done({ ...m, encoding: { kind, codes: m.encoding.codes ?? seedCustomCodes(m) } });
}

export function setCustomCode(m: Machine, id: string, code: string): EditResult {
  if (!/^[01]*$/.test(code)) return refuse('A code is made of 0 and 1');
  if (code.length > MAX_CODE_WIDTH) return refuse(`A code has at most ${MAX_CODE_WIDTH} bits`);
  const codes = { ...(m.encoding.codes ?? seedCustomCodes(m)), [id]: code };
  return done({ ...m, encoding: { kind: 'custom', codes } });
}
