import { describe, expect, it } from 'vitest';
import { machineEquations } from '../../core/fsm/equations';
import { setEncoding, setCustomCode } from '../../core/fsm/edit';
import { trafficLightMachine } from '../../core/fsm/examples';
import type { Machine } from '../../core/fsm/types';
import {
  bitsFieldError,
  customCodeFlags,
  equationKmap,
  noKmapReason,
  panelKeepsKey,
  rowMatchesInputs,
  shownRefusal,
} from './statesPanelModel';
import { checksOf, equationsOf, stateTableOf } from './statesDerived';

const ok = (r: ReturnType<typeof setEncoding>): Machine => {
  if (!r.ok) throw new Error(r.error);
  return r.machine;
};

describe('bitsFieldError', () => {
  it('takes exactly width bits of 0/1', () => {
    expect(bitsFieldError('LA', 2, '10')).toBeNull();
    expect(bitsFieldError('LA', 2, '1')).toBe('LA takes 2 bits of 0 or 1');
    expect(bitsFieldError('Y', 1, '2')).toBe('Y takes 1 bit of 0 or 1');
  });
});

describe('rowMatchesInputs', () => {
  it('treats X as either value', () => {
    expect(rowMatchesInputs('0X', ['TA', 'TB'], { TA: 0, TB: 1 })).toBe(true);
    expect(rowMatchesInputs('0X', ['TA', 'TB'], { TA: 1, TB: 1 })).toBe(false);
    expect(rowMatchesInputs('', [], {})).toBe(true);
  });
});

describe('customCodeFlags', () => {
  it('flags the stray width, a duplicate and a missing code', () => {
    let m = ok(setEncoding(trafficLightMachine(), 'custom'));
    expect(customCodeFlags(m)).toEqual({});
    const [s0, s1, s2, s3] = m.states.map((s) => s.id);
    m = ok(setCustomCode(m, s1!, '000'));
    m = ok(setCustomCode(m, s2!, '00'));
    m = ok(setCustomCode(m, s3!, ''));
    const flags = customCodeFlags(m);
    expect(flags[s0!]).toBeUndefined();
    expect(flags[s1!]).toBe('Not 2 bits');
    expect(flags[s2!]).toBe('Same as S0');
    expect(flags[s3!]).toBe('No code');
  });

  it('asks for enough bits', () => {
    let m = ok(setEncoding(trafficLightMachine(), 'custom'));
    for (const [i, s] of m.states.entries()) m = ok(setCustomCode(m, s.id, i === 0 ? '0' : '1'));
    expect(customCodeFlags(m)[m.states[0]!.id]).toBe('At least 2 bits');
  });
});

describe('equationKmap', () => {
  it('draws the traffic light D1 with one group per product term', () => {
    const eqs = machineEquations(trafficLightMachine());
    if (!eqs.ok) throw new Error(eqs.reason);
    const d1 = eqs.next[0]!;
    const k = equationKmap(d1)!;
    expect(k.grid.inputCount).toBe(4);
    expect(k.groups).toHaveLength(d1.table!.cover.length);
    const ones = k.grid.cells.flat().filter((c) => c.value === 1);
    expect(ones.map((c) => c.minterm).sort((a, b) => a - b)).toEqual(
      [...d1.table!.ones].sort((a, b) => a - b),
    );
    for (const g of k.groups) for (const mt of g) expect(d1.table!.ones).toContain(mt);
  });

  it('has none for one-hot, and says why', () => {
    const eqs = machineEquations(ok(setEncoding(trafficLightMachine(), 'onehot')));
    if (!eqs.ok) throw new Error(eqs.reason);
    expect(equationKmap(eqs.next[0]!)).toBeNull();
    expect(noKmapReason(eqs.next[0]!)).toMatch(/One-hot/);
  });
});

describe('panelKeepsKey', () => {
  const none = { ctrlKey: false, metaKey: false, altKey: false };
  it('keeps typed keys in a field and Space on a button', () => {
    for (const key of ['1', ' ', '.', 'p', 'T', 'Delete', 'Backspace'])
      expect(panelKeepsKey('INPUT', key, none)).toBe(true);
    expect(panelKeepsKey('BUTTON', ' ', none)).toBe(true);
    expect(panelKeepsKey('BUTTON', '.', none)).toBe(false);
    expect(panelKeepsKey('INPUT', 'Escape', none)).toBe(false);
    expect(panelKeepsKey('INPUT', 's', { ...none, ctrlKey: true })).toBe(false);
    expect(panelKeepsKey('DIV', ' ', none)).toBe(false);
  });
});

describe('statesDerived', () => {
  it('computes once per machine object', () => {
    const m = trafficLightMachine();
    expect(checksOf(m)).toBe(checksOf(m));
    expect(equationsOf(m)).toBe(equationsOf(m));
    expect(stateTableOf(m, { compact: true })).toBe(stateTableOf(m, { compact: true }));
    expect(stateTableOf(m, { compact: true })).not.toBe(stateTableOf(m, {}));
    expect(checksOf({ ...m })).not.toBe(checksOf(m));
  });
});

describe('shownRefusal', () => {
  it('shows a Remove refusal only while the notice still carries it', () => {
    expect(shownRefusal('A is used by S0', 'A is used by S0')).toBe('A is used by S0');
    expect(shownRefusal('A is used by S0', null)).toBeNull();
    expect(shownRefusal('A is used by S0', 'S1 is now the reset state')).toBeNull();
    expect(shownRefusal(null, null)).toBeNull();
  });
});
