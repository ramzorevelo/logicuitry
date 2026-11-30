import { describe, expect, it } from 'vitest';
import { resistorBands } from './resistorBands';

describe('resistorBands', () => {
  it('reads 330 ohm as orange orange brown', () => {
    expect(resistorBands(330)).toEqual(['orange', 'orange', 'brown', 'gold']);
  });

  it('reads 1 k and 10 k', () => {
    expect(resistorBands(1000)).toEqual(['brown', 'black', 'red', 'gold']);
    expect(resistorBands(10000)).toEqual(['brown', 'black', 'orange', 'gold']);
  });

  it('reads 4.7 k and 220', () => {
    expect(resistorBands(4700)).toEqual(['yellow', 'violet', 'red', 'gold']);
    expect(resistorBands(220)).toEqual(['red', 'red', 'brown', 'gold']);
  });

  it('uses the gold and silver multipliers below 10 ohm', () => {
    expect(resistorBands(4.7)).toEqual(['yellow', 'violet', 'gold', 'gold']);
    expect(resistorBands(0.47)).toEqual(['yellow', 'violet', 'silver', 'gold']);
  });

  it('handles 10 ohm and a value that rounds up a decade', () => {
    expect(resistorBands(10)).toEqual(['brown', 'black', 'black', 'gold']);
    expect(resistorBands(999)).toEqual(['brown', 'black', 'red', 'gold']);
  });

  it('draws zero or negative as a jumper', () => {
    expect(resistorBands(0)).toEqual(['black', 'black', 'black', 'gold']);
  });
});
