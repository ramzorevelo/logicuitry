import { describe, expect, it } from 'vitest';
import { comp } from '../model/testFixtures';
import type { Component, StateMachine } from '../model/types';
import { boardAnalysisOf, circuit, nextTable } from './fsmFixtures';

const record = (id: string, bits: string[]): StateMachine => ({ id, name: id, bits, states: [] });

/** Flip-flops f0..f2 with Q nets labelled Q0..Q2, each wired by `links`. */
function flops(links: string[], extra: Component[] = []) {
  const parts: Component[] = [comp('clk', 'clock'), comp('a', 'toggle', undefined, 'A'), ...extra];
  const wired: string[] = [];
  for (let i = 0; i < 3; i++) {
    parts.push(
      comp(`f${i}`, 'dff'),
      comp(`n${i}`, 'netlabel', undefined, `Q${i}`),
      comp(`l${i}`, 'led', undefined, `L${i}`),
    );
    wired.push(`clk.y-f${i}.clk`, `f${i}.q-n${i}.a`, `f${i}.q-l${i}.a`);
  }
  return circuit(parts, [...wired, ...links]);
}

describe('splitting a board by its encoding records', () => {
  it('analyses each record as its own machine when the sets do not read each other', () => {
    const b = flops(['f0.qn-f0.d', 'a.y-f1.d', 'f1.q-f2.d']);
    const a = boardAnalysisOf(b, [record('T', ['Q0']), record('Shift', ['Q2', 'Q1'])]);
    expect(a.notSplit).toBeNull();
    const [t, shift] = a.machines;
    expect(t!.bits.map((x) => x.label)).toEqual(['Q0']);
    expect(nextTable(t!)).toEqual([
      ['1', '1'],
      ['0', '0'],
    ]);
    expect(t!.outputs).toEqual(['main/L0']);
    expect(shift!.bits.map((x) => x.label)).toEqual(['Q2', 'Q1']);
    expect(nextTable(shift!)[1]).toEqual(['10', '11']);
    expect(shift!.outputs).toEqual(['main/L1', 'main/L2']);
  });

  it('keeps one machine and says why when one set reads another', () => {
    const b = flops(['a.y-f0.d', 'f0.q-f1.d', 'f1.q-f2.d']);
    const a = boardAnalysisOf(b, [record('Head', ['Q0']), record('Tail', ['Q2', 'Q1'])]);
    expect(a.machines).toHaveLength(1);
    expect(a.notSplit).toBe(
      'The next state of Tail reads the state of Head, so the board is analysed as one machine',
    );
  });

  it('keeps one machine when an output reads two sets', () => {
    const b = flops(
      ['f0.qn-f0.d', 'f1.qn-f1.d', 'f2.qn-f2.d', 'f0.q-g.a', 'f1.q-g.b', 'g.y-y.a'],
      [comp('g', 'and'), comp('y', 'led', undefined, 'Y')],
    );
    const a = boardAnalysisOf(b, [record('One', ['Q0']), record('Two', ['Q2', 'Q1'])]);
    expect(a.machines).toHaveLength(1);
    expect(a.notSplit).toMatch(/^main\/Y reads the state of both One and Two/);
  });

  it('keeps one machine when the records leave a bit out or overlap', () => {
    const b = flops(['f0.qn-f0.d', 'f1.qn-f1.d', 'f2.qn-f2.d']);
    for (const records of [
      [record('x', ['Q0']), record('y', ['Q1'])],
      [record('x', ['Q0', 'Q1']), record('y', ['Q1', 'Q2'])],
    ]) {
      const a = boardAnalysisOf(b, records);
      expect(a.machines).toHaveLength(1);
      expect(a.notSplit).toMatch(/do not divide the flip-flops/);
    }
  });

  it('has nothing to split with one record or none', () => {
    const b = flops(['f0.qn-f0.d', 'f1.qn-f1.d', 'f2.qn-f2.d']);
    expect(boardAnalysisOf(b, [record('x', ['Q0'])]).notSplit).toBeNull();
    expect(boardAnalysisOf(b, []).notSplit).toBeNull();
  });
});
