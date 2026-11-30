import { describe, expect, it } from 'vitest';
import { comp } from '../model/testFixtures';
import type { Component, StateMachine } from '../model/types';
import { compareBitNames } from './bitOrder';
import { analysisOf, circuit } from './fsmFixtures';

const machine = (bits: string[]): StateMachine => ({ id: 'm', name: 'M', bits, states: [] });

/** Three flip-flops in one shift chain, Q nets labelled as given (null: no label). */
function chain(labels: (string | null)[]) {
  const parts: Component[] = [comp('clk', 'clock'), comp('a', 'toggle', undefined, 'A')];
  const links: string[] = [];
  labels.forEach((label, i) => {
    parts.push(comp(`f${i}`, 'dff'));
    links.push(`clk.y-f${i}.clk`, i === 0 ? 'a.y-f0.d' : `f${i - 1}.q-f${i}.d`);
    if (label) {
      parts.push(comp(`n${i}`, 'netlabel', undefined, label));
      links.push(`f${i}.q-n${i}.a`);
    }
  });
  parts.push(comp('l', 'led'));
  links.push(`f${labels.length - 1}.q-l.a`);
  return circuit(parts, links);
}

describe('compareBitNames', () => {
  it('counts a trailing number down and keeps stems in natural order', () => {
    expect(['S0', 'Q', 'S1', 'Q2', 'S10'].sort(compareBitNames)).toEqual([
      'Q',
      'Q2',
      'S10',
      'S1',
      'S0',
    ]);
    expect(['W[0]', 'W[1]'].sort(compareBitNames)).toEqual(['W[1]', 'W[0]']);
  });
});

describe('orderStateBits', () => {
  it('orders by Q net label, MSB first', () => {
    const a = analysisOf(chain(['Q0', 'Q2', 'Q1']));
    expect(a.bits.map((b) => b.label)).toEqual(['Q2', 'Q1', 'Q0']);
    expect(a.bitOrder).toBe('label');
  });

  it('falls back to the path, labelled bits first', () => {
    const a = analysisOf(chain([null, 'S', null]));
    expect(a.bits.map((b) => b.path)).toEqual(['main/f1', 'main/f2', 'main/f0']);
    expect(analysisOf(chain([null, null, null])).bitOrder).toBe('path');
  });

  it('follows the first record covering every bit, by net label or flip-flop path', () => {
    const b = chain(['Q0', 'Q1', 'Q2']);
    const a = analysisOf(b, [machine(['Q0', 'main/f1', 'Q2'])]);
    expect(a.bits.map((x) => x.path)).toEqual(['main/f0', 'main/f1', 'main/f2']);
    expect(a.bitOrder).toBe('record');
    expect(a.id).toBe('m');
  });

  it('falls back without throwing on a partial, foreign or duplicated record', () => {
    const b = chain(['Q0', 'Q1', 'Q2']);
    for (const bits of [
      ['Q0', 'Q1'],
      ['Q0', 'Q1', 'A'],
      ['Q0', 'Q0', 'Q1'],
      ['Q0', 'Q1', 'nope'],
    ]) {
      const a = analysisOf(b, [machine(bits)]);
      expect(a.bitOrder).toBe('label');
      expect(a.bits.map((x) => x.label)).toEqual(['Q2', 'Q1', 'Q0']);
    }
  });

  it('breaks a tie between two groups both labelling a net Q0', () => {
    const parts: Component[] = [comp('clk', 'clock')];
    const links: string[] = [];
    for (const g of ['g2', 'g1']) {
      parts.push(
        { ...comp(`${g}f`, 'dff'), group: g },
        { ...comp(`${g}n`, 'netlabel', undefined, 'Q0'), group: g },
        { ...comp(`${g}l`, 'led'), group: g },
      );
      links.push(`clk.y-${g}f.clk`, `${g}f.qn-${g}f.d`, `${g}f.q-${g}n.a`, `${g}f.q-${g}l.a`);
    }
    const b = circuit(parts, links, {
      groups: [
        { id: 'g1', name: 'Left' },
        { id: 'g2', name: 'Right' },
      ],
    });
    const a = analysisOf(b);
    expect(a.bits.map((x) => x.label)).toEqual(['Left/Q0', 'Right/Q0']);
  });
});
