import { describe, expect, it } from 'vitest';
import { snailMachine, trafficLightMachine } from './examples';
import { machineHash } from './hash';
import type { Machine } from './types';

const base = (): Machine => trafficLightMachine();

describe('machineHash', () => {
  it('is 16 lowercase hex chars and stable', () => {
    const h = machineHash(base());
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(machineHash(base())).toBe(h);
    expect(machineHash(snailMachine())).not.toBe(h);
  });

  it('ignores layout, names and ids', () => {
    const h = machineHash(base());
    const m = base();
    m.name = 'Other';
    m.id = 'other';
    m.states[0]!.x += 50;
    m.states[1]!.name = 'Renamed';
    m.arrows[0]!.bend = 30;
    m.arrows[0]!.loopAngle = 90;
    expect(machineHash(m)).toBe(h);

    const ids = base();
    const map = new Map(ids.states.map((s, i) => [s.id, `q${i}`]));
    ids.states.forEach((s) => (s.id = map.get(s.id)!));
    ids.arrows.forEach((a, i) => {
      a.id = `x${i}`;
      a.from = map.get(a.from)!;
      a.to = map.get(a.to)!;
    });
    ids.reset = map.get(ids.reset)!;
    expect(machineHash(ids)).toBe(h);
  });

  it('ignores arrow order', () => {
    const m = base();
    m.arrows.reverse();
    expect(machineHash(m)).toBe(machineHash(base()));
  });

  it('ignores condition spelling', () => {
    const a = base();
    const b = base();
    const c = base();
    a.arrows[0]!.cond = 'TA TB';
    b.arrows[0]!.cond = 'TA·TB';
    c.arrows[0]!.cond = 'TATB';
    expect(machineHash(a)).toBe(machineHash(b));
    expect(machineHash(a)).toBe(machineHash(c));
  });

  it('treats missing outputs as zeros', () => {
    const a = base();
    const b = base();
    a.states[0]!.outputs = { LA: '00', LB: '00' };
    b.states[0]!.outputs = {};
    expect(machineHash(a)).toBe(machineHash(b));
  });

  it('changes with a condition meaning', () => {
    const m = base();
    m.arrows[0]!.cond = "TA'";
    expect(machineHash(m)).not.toBe(machineHash(base()));
  });

  it('changes with an unparsable condition text', () => {
    const a = base();
    const b = base();
    a.arrows[0]!.cond = 'TA +';
    b.arrows[0]!.cond = 'TA *';
    expect(machineHash(a)).not.toBe(machineHash(b));
  });

  it('changes with a Moore output value', () => {
    const m = base();
    m.states[0]!.outputs = { LA: '11', LB: '10' };
    expect(machineHash(m)).not.toBe(machineHash(base()));
  });

  it('changes with a Mealy arrow output', () => {
    const m = snailMachine();
    m.arrows[0]!.outputs = { Y: '1' };
    expect(machineHash(m)).not.toBe(machineHash(snailMachine()));
  });

  it('changes with an output width', () => {
    const m = base();
    m.outputs[0]!.width = 3;
    expect(machineHash(m)).not.toBe(machineHash(base()));
  });

  it('changes with the encoding', () => {
    const m = base();
    m.encoding = { kind: 'gray' };
    expect(machineHash(m)).not.toBe(machineHash(base()));
  });

  it('changes with custom codes', () => {
    const a = base();
    const b = base();
    a.encoding = { kind: 'custom', codes: { s0: '00', s1: '01', s2: '10', s3: '11' } };
    b.encoding = { kind: 'custom', codes: { s0: '00', s1: '01', s2: '11', s3: '10' } };
    expect(machineHash(a)).not.toBe(machineHash(b));
  });

  it('changes with the reset state', () => {
    const m = base();
    m.reset = 's1';
    expect(machineHash(m)).not.toBe(machineHash(base()));
  });

  it('keeps the hashes the examples had before machine format 2', () => {
    expect(machineHash(trafficLightMachine())).toBe('3be8d779f38adc65');
    expect(machineHash(snailMachine())).toBe('73868363f9b2494f');
  });

  it('hashes the Snail typed as bits the same as its course spelling', () => {
    const snail = snailMachine();
    const course = {
      ...snail,
      arrows: snail.arrows.map((a) => ({ ...a, cond: a.cond === '1' ? 'A' : "A'" })),
    };
    course.arrows.forEach((a) => delete a.bitsLabel);
    expect(machineHash(course)).toBe(machineHash(snail));
  });

  it('hashes A, A=1, a one-input 1 and a padded bit string alike', () => {
    const withCond = (cond: string, inputs = ['A']): string => {
      const m = snailMachine();
      m.inputs = inputs;
      m.arrows[0]!.cond = cond;
      return machineHash(m);
    };
    const h = withCond('A');
    expect(withCond('A=1')).toBe(h);
    expect(withCond('1')).toBe(h);
    expect(withCond('1-', ['A', 'B'])).toBe(withCond('A', ['A', 'B']));
    expect(withCond('-0', ['A', 'B'])).toBe(withCond("B'", ['A', 'B']));
    expect(withCond('-')).toBe(withCond(''));
  });

  it('hashes a condition true or false for every input as that constant', () => {
    const withCond = (cond: string): string => {
      const m = base();
      m.arrows[0]!.cond = cond;
      return machineHash(m);
    };
    expect(withCond("TA TA'")).toBe(withCond('0'));
    expect(withCond("TA + TA'")).toBe(withCond(''));
  });

  it('ignores the bits flag and the output style', () => {
    const m = snailMachine();
    m.arrowOutputs = 'names';
    m.arrows.forEach((a) => delete a.bitsLabel);
    expect(machineHash(m)).toBe(machineHash(snailMachine()));
  });

  it('changes with state order', () => {
    const m = base();
    m.states.reverse();
    expect(machineHash(m)).not.toBe(machineHash(base()));
  });
});
