import { describe, expect, it } from 'vitest';
import {
  addInput,
  addArrow,
  addOutput,
  addState,
  blankMachine,
  deleteItems,
  moveStateOrder,
  removeInput,
  reattachArrow,
  removeOutput,
  renameInput,
  renameState,
  renameOutput,
  setArrowLabel,
  setArrowOutputStyle,
  setBend,
  setCustomCode,
  setEncoding,
  setOutputWidth,
  setStateOutput,
  type EditResult,
} from './edit';
import { parseArrowLabel } from './condition';
import { snailMachine, trafficLightMachine } from './examples';
import { machineHash } from './hash';
import { outputValue } from './machine';
import { STATE_RADIUS, type Machine, type MachineArrow } from './types';

function ok(r: EditResult): Machine {
  if (!r.ok) throw new Error(r.error);
  return r.machine;
}

describe('states and arrows', () => {
  it('adds a state with the next free name and zero Moore outputs', () => {
    const r = addState(trafficLightMachine(), 0, 0);
    expect(r).toMatchObject({ ok: true, id: 's4' });
    expect(ok(r).states.at(-1)).toMatchObject({ name: 'S4', outputs: { LA: '00', LB: '00' } });
  });

  it('keeps the last state and moves reset off a deleted one', () => {
    const m = trafficLightMachine();
    expect(
      deleteItems(
        m,
        m.states.map((s) => s.id),
        [],
      ),
    ).toMatchObject({ ok: false });
    const r = deleteItems(m, ['s0'], []);
    expect(r).toMatchObject({ ok: true, notice: 'S1 is now the reset state' });
    const after = ok(r);
    expect(after.reset).toBe('s1');
    expect(after.arrows.some((a) => a.from === 's0' || a.to === 's0')).toBe(false);
  });

  it('gives a second self-loop a free angle and Mealy arrows zero outputs', () => {
    const m = ok(addArrow(trafficLightMachine(), 's0', 's0'));
    expect(m.arrows.at(-1)!.loopAngle).toBe(90);
    expect(ok(addArrow(snailMachine(), 's0', 's1')).arrows.at(-1)!.outputs).toEqual({ Y: '0' });
  });
});

describe('inputs', () => {
  it('renames through every condition', () => {
    const m = ok(renameInput(trafficLightMachine(), 'TA', 'CARS'));
    expect(m.inputs).toEqual(['CARS', 'TB']);
    expect(m.arrows.map((a) => a.cond)).toEqual(['CARS', "CARS'", '', 'TB', "TB'", '']);
  });

  it('refuses a clashing or reserved name', () => {
    expect(renameInput(trafficLightMachine(), 'TA', 'TB')).toMatchObject({ ok: false });
    expect(renameInput(trafficLightMachine(), 'TA', 'Q0')).toMatchObject({ ok: false });
  });

  it('refuses to remove an input a condition uses, naming the arrows', () => {
    expect(removeInput(trafficLightMachine(), 'TA')).toEqual({
      ok: false,
      error: 'TA is used by S0 to S0, S0 to S1',
    });
  });
});

describe('outputs', () => {
  it('re-keys, removes and resizes every record', () => {
    let m = ok(renameOutput(trafficLightMachine(), 'LA', 'NS'));
    expect(m.states[0]!.outputs).toEqual({ NS: '00', LB: '10' });
    m = ok(setOutputWidth(m, 'LB', 3));
    expect(m.states[0]!.outputs!['LB']).toBe('010');
    m = ok(setOutputWidth(m, 'LB', 1));
    expect(m.states[0]!.outputs!['LB']).toBe('0');
    m = ok(removeOutput(m, 'NS'));
    expect(m.states[0]!.outputs).toEqual({ LB: '0' });
    expect(removeOutput(m, 'LB')).toMatchObject({ ok: false });
  });

  it('adds an output as zeros and validates values against the width', () => {
    const m = ok(addOutput(trafficLightMachine(), 'WALK'));
    expect(m.states.every((s) => s.outputs!['WALK'] === '0')).toBe(true);
    expect(setStateOutput(m, 's0', 'LA', '1')).toMatchObject({ ok: false });
    expect(ok(setStateOutput(m, 's0', 'LA', '11')).states[0]!.outputs!['LA']).toBe('11');
  });
});

describe('encoding', () => {
  it('seeds custom codes from the current encoding', () => {
    const gray = ok(setEncoding(trafficLightMachine(), 'gray'));
    expect(ok(setEncoding(gray, 'custom')).encoding.codes).toEqual({
      s0: '00',
      s1: '01',
      s2: '11',
      s3: '10',
    });
    expect(ok(setCustomCode(trafficLightMachine(), 's3', '00')).encoding.kind).toBe('custom');
    expect(setCustomCode(trafficLightMachine(), 's3', '2')).toMatchObject({ ok: false });
  });

  it('reorders states for the code order', () => {
    const m = ok(moveStateOrder(trafficLightMachine(), 's1', 1));
    expect(m.states.map((s) => s.id)).toEqual(['s0', 's2', 's1', 's3']);
  });

  it('starts a blank machine with one reset state', () => {
    const m = blankMachine('moore', 'm1', 'Lock');
    expect(m.states).toHaveLength(1);
    expect(m.reset).toBe('s0');
  });
});

describe('review fixes', () => {
  it('renames with the old names, so a glued word keeps its meaning', () => {
    const base = blankMachine('moore', 'm', 'M');
    const ab = ok(addInput(base, 'B'));
    const withArrow = ok(addArrow(ab, 's0', 's0'));
    const m: Machine = { ...withArrow, arrows: [{ ...withArrow.arrows[0]!, cond: 'AB' }] };
    expect(ok(renameInput(m, 'A', 'AB')).arrows[0]!.cond).toBe('AB B');
  });

  it('compares trimmed state names', () => {
    expect(renameState(trafficLightMachine(), 's1', 'S0 ')).toMatchObject({ ok: false });
  });

  it('refuses reserved names in any case', () => {
    expect(addInput(trafficLightMachine(), 'Reset')).toMatchObject({ ok: false });
    expect(addInput(trafficLightMachine(), 'clk')).toMatchObject({ ok: false });
    expect(addInput(trafficLightMachine(), 'q3')).toMatchObject({ ok: false });
  });

  it("counts a wide output's bits as names", () => {
    expect(addOutput(trafficLightMachine(), 'LA1')).toEqual({
      ok: false,
      error: 'LA1 is already used',
    });
    expect(addInput(trafficLightMachine(), 'LB0')).toMatchObject({ ok: false });
    const m = ok(addOutput(trafficLightMachine(), 'X2'));
    expect(ok(addOutput(m, 'X', 1)).outputs).toHaveLength(4);
    const withX = ok(addOutput(m, 'X', 1));
    expect(setOutputWidth(withX, 'X', 3)).toEqual({ ok: false, error: 'X2 is already used' });
  });

  it('checks widths and code lengths', () => {
    expect(addOutput(trafficLightMachine(), 'W', 0)).toMatchObject({ ok: false });
    expect(addOutput(trafficLightMachine(), 'W', 9)).toMatchObject({ ok: false });
    expect(setCustomCode(trafficLightMachine(), 's0', '1'.repeat(17))).toMatchObject({ ok: false });
    expect(ok(setCustomCode(trafficLightMachine(), 's0', '')).encoding.codes!['s0']).toBe('');
  });
});

const arrow = (m: Machine, id: string): MachineArrow => m.arrows.find((a) => a.id === id)!;

/** What the canvas draws for a bits-label arrow: its condition, `/`, then its current outputs. */
const drawnLabel = (m: Machine, id: string): string => {
  const a = arrow(m, id);
  return `${a.cond}/${m.outputs.map((o) => outputValue(a.outputs, o.name, o.width)).join('')}`;
};

function twoInputs(conds: string[]): Machine {
  const m = blankMachine('mealy', 'm', 'M');
  return {
    ...m,
    inputs: ['A', 'B'],
    arrows: conds.map((cond, i) => ({ id: `a${i}`, from: 's0', to: 's0', cond, loopAngle: 270 })),
  };
}

describe('canvas labels', () => {
  it('sets condition, outputs and the bits flag in one result', () => {
    const m = ok(setArrowLabel(snailMachine(), 'a1', '1/1'));
    expect(arrow(m, 'a1')).toMatchObject({ cond: '1', outputs: { Y: '1' }, bitsLabel: true });
  });

  it('clears the flag and keeps the outputs for a label without a slash', () => {
    const m = ok(setArrowLabel(snailMachine(), 'a3', "A'"));
    expect(arrow(m, 'a3').cond).toBe("A'");
    expect(arrow(m, 'a3').outputs).toEqual({ Y: '1' });
    expect('bitsLabel' in arrow(m, 'a3')).toBe(false);
  });

  it('sets a Moore condition only', () => {
    const m = ok(setArrowLabel(trafficLightMachine(), 'a0', ' TA TB '));
    expect(arrow(m, 'a0')).toEqual({ ...arrow(trafficLightMachine(), 'a0'), cond: 'TA TB' });
  });

  it('writes the Snail as the book draws it: loops up, labels as bits', () => {
    const m = snailMachine();
    expect(m.arrows.map((a) => drawnLabel(m, a.id))).toEqual(['1/0', '0/0', '0/0', '1/1']);
    expect(m.arrows.every((a) => a.bitsLabel)).toBe(true);
    expect(m.arrows.filter((a) => a.from === a.to).map((a) => a.loopAngle)).toEqual([270, 270]);
  });

  it('returns the same machine for an unchanged commit', () => {
    const snail = snailMachine();
    expect(ok(setArrowLabel(snail, 'a0', '1/0'))).toBe(snail);
    expect(ok(setArrowLabel(snail, 'a0', ' 1 / 0 '))).toBe(snail);
    const traffic = trafficLightMachine();
    expect(ok(setArrowLabel(traffic, 'a1', "TA'"))).toBe(traffic);
  });

  it('refuses with the parse error', () => {
    expect(setArrowLabel(snailMachine(), 'a0', '1/0/1')).toEqual({
      ok: false,
      error: 'A label takes one /',
    });
    expect(setArrowLabel(trafficLightMachine(), 'a0', 'TA/1')).toMatchObject({ ok: false });
    expect(setArrowLabel(snailMachine(), 'nope', '1')).toMatchObject({ ok: false });
  });

  it('switches the Mealy output style, Mealy only', () => {
    const snail = snailMachine();
    expect(ok(setArrowOutputStyle(snail, 'names')).arrowOutputs).toBe('names');
    expect(ok(setArrowOutputStyle(snail, 'bits'))).toBe(snail);
    expect(setArrowOutputStyle(trafficLightMachine(), 'names')).toMatchObject({ ok: false });
  });

  it('keeps bits labels drawable through output rename and width edits', () => {
    let m = ok(renameOutput(snailMachine(), 'Y', 'Z'));
    expect(arrow(m, 'a3')).toMatchObject({ outputs: { Z: '1' }, bitsLabel: true });
    expect(drawnLabel(m, 'a3')).toBe('1/1');
    m = ok(setOutputWidth(m, 'Z', 2));
    expect(drawnLabel(m, 'a3')).toBe('1/01');
    expect(parseArrowLabel(drawnLabel(m, 'a3'), m)).toMatchObject({ outputs: { Z: '01' } });
    m = ok(addOutput(m, 'W'));
    expect(drawnLabel(m, 'a3')).toBe('1/010');
    m = ok(removeOutput(m, 'Z'));
    expect(drawnLabel(m, 'a3')).toBe('1/0');
  });
});

describe('bit-string conditions under input edits', () => {
  it('pads every bit string with a dont-care column, keeping its meaning', () => {
    const before = snailMachine();
    const m = ok(addInput(before, 'B'));
    expect(m.arrows.map((a) => a.cond)).toEqual(['1-', '0-', '0-', '1-']);
    const courseSpelling = {
      ...before,
      arrows: before.arrows.map((a) => ({ ...a, cond: a.cond === '1' ? 'A' : "A'" })),
    };
    expect(machineHash(m)).toBe(machineHash(ok(addInput(courseSpelling, 'B'))));
  });

  it('drops a column that is a dont-care in every bit string', () => {
    const m = ok(removeInput(twoInputs(['-1', 'x0', 'B']), 'A'));
    expect(m.inputs).toEqual(['B']);
    expect(m.arrows.map((a) => a.cond)).toEqual(['1', '0', 'B']);
  });

  it('refuses when a bit string needs the input, naming the arrows', () => {
    expect(removeInput(twoInputs(['1-', '10', 'B']), 'B')).toEqual({
      ok: false,
      error: 'B is used by S0 to S0, S0 to S0',
    });
  });

  it('respells a constant when one input is left, so it does not become the input', () => {
    const m = ok(removeInput(twoInputs(['1', '0']), 'B'));
    expect(m.arrows.map((a) => a.cond)).toEqual(['', "A A'"]);
    const none = { ...twoInputs(['0']), inputs: [] };
    expect(ok(addInput(none, 'C')).arrows[0]!.cond).toBe("C C'");
  });
});

describe('reattach and new loops', () => {
  it('turns an arrow into a loop: no bend, a free loop angle', () => {
    const base = ok(setBend(trafficLightMachine(), 'a1', 30));
    const m = ok(reattachArrow(base, 'a1', 'to', 's0'));
    expect(arrow(m, 'a1')).toEqual({ id: 'a1', from: 's0', to: 's0', cond: "TA'", loopAngle: 90 });
  });

  it('drops the loop angle from a loop that stops being one', () => {
    const m = ok(reattachArrow(trafficLightMachine(), 'a0', 'from', 's3'));
    expect(arrow(m, 'a0')).toEqual({ id: 'a0', from: 's3', to: 's0', cond: 'TA' });
  });

  it('keeps the bend between two states and refuses a missing state', () => {
    const base = ok(setBend(trafficLightMachine(), 'a1', 30));
    expect(arrow(ok(reattachArrow(base, 'a1', 'to', 's2')), 'a1').bend).toBe(30);
    expect(ok(reattachArrow(base, 'a1', 'to', 's1'))).toBe(base);
    expect(reattachArrow(base, 'a1', 'to', 'zz')).toMatchObject({ ok: false });
  });

  it('points a new loop up unless a state sits directly above', () => {
    const traffic = trafficLightMachine();
    expect(ok(addArrow(traffic, 's1', 's1')).arrows.at(-1)!.loopAngle).toBe(270);
    expect(ok(addArrow(traffic, 's3', 's3')).arrows.at(-1)!.loopAngle).toBe(90);
    const near = ok(addState(blankMachine('moore', 'm', 'M'), 160 + 2 * STATE_RADIUS - 1, 0));
    expect(ok(addArrow(near, 's0', 's0')).arrows.at(-1)!.loopAngle).toBe(90);
    const apart = ok(addState(blankMachine('moore', 'm', 'M'), 160 + 2 * STATE_RADIUS, 0));
    expect(ok(addArrow(apart, 's0', 's0')).arrows.at(-1)!.loopAngle).toBe(270);
    const below = ok(addState(blankMachine('moore', 'm', 'M'), 160, 400));
    expect(ok(addArrow(below, 's0', 's0')).arrows.at(-1)!.loopAngle).toBe(270);
    // Far up the same column is not a neighbour: the loop stays up.
    const far = ok(addState(blankMachine('moore', 'm', 'M'), 160, -6 * STATE_RADIUS - 200));
    expect(ok(addArrow(far, 's0', 's0')).arrows.at(-1)!.loopAngle).toBe(270);
  });
});
