import { describe, expect, it } from 'vitest';
import { conditionOf, reachableFrom, transitionsOf, type EdgeCondition } from './graph';

/** `A B' + C`, or `1` for always: how a golden reads a condition. */
function text(c: EdgeCondition): string {
  if (c.form === 'always') return '1';
  return c.terms.map((t) => t.map((l) => `${l.var}${l.negated ? "'" : ''}`).join(' ')).join(' + ');
}

describe('conditionOf', () => {
  it('says always when every input row takes the edge, and with no inputs', () => {
    expect(conditionOf([0, 1], ['A'])).toEqual({ rows: [0, 1], form: 'always', terms: [] });
    expect(conditionOf([0], [])).toEqual({ rows: [0], form: 'always', terms: [] });
  });

  it('reads one input as a literal', () => {
    expect(text(conditionOf([0], ['A']))).toBe("A'");
    expect(text(conditionOf([1], ['A']))).toBe('A');
  });

  it('minimizes over two to four inputs with the K-map cover', () => {
    const c = conditionOf([1, 3, 6, 7], ['A', 'B', 'C']);
    expect(c.form).toBe('minimal');
    expect(text(c)).toBe("A' C + A B");
  });

  it('falls back to one full product per row past the K-map cap', () => {
    const inputs = ['A', 'B', 'C', 'D', 'E'];
    const c = conditionOf([31, 0], inputs);
    expect(c.form).toBe('canonical');
    expect(c.rows).toEqual([0, 31]);
    expect(text(c)).toBe("A' B' C' D' E' + A B C D E");
  });
});

describe('transitionsOf', () => {
  // Golden: a deliberate two-input machine; change only with the rule it pins.
  it('gives one edge per pair, self-loops included, sorted by from then to', () => {
    const next = [
      [0, 1, 1, 1],
      [2, 2, 1, null],
      [0, 0, 0, 0],
      [3, 3, 3, 3],
    ];
    const lines = transitionsOf(next, ['A', 'B']).map(
      (t) => `${t.from} -> ${t.to}: ${text(t.condition)}`,
    );
    expect(lines).toEqual([
      "0 -> 0: A' B'",
      '0 -> 1: B + A',
      "1 -> 1: A B'",
      "1 -> 2: A'",
      '2 -> 0: 1',
      '3 -> 3: 1',
    ]);
  });

  it('reaches codes breadth first from reset, never an unreachable one', () => {
    const t = transitionsOf(
      [
        [1, 1],
        [2, 0],
        [0, 0],
        [3, 1],
      ],
      ['A'],
    );
    expect(reachableFrom(0, t)).toEqual([0, 1, 2]);
    expect(reachableFrom(3, t)).toEqual([0, 1, 2, 3]);
  });
});
