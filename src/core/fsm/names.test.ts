import { describe, expect, it } from 'vitest';
import { nextId, nextStateName, signalNameError, stateNameError } from './names';

describe('signalNameError', () => {
  it('accepts plain names', () => {
    expect(signalNameError('TA', [])).toBeNull();
    expect(signalNameError('x1', ['TA'])).toBeNull();
  });
  it('rejects bad shapes', () => {
    for (const bad of ['', '1A', 'A_B', 'A B', "A'"])
      expect(signalNameError(bad, [])).not.toBeNull();
  });
  it('rejects operator words in any case', () => {
    for (const w of ['AND', 'or', 'Xor', 'xnor', 'Not'])
      expect(signalNameError(w, [])).not.toBeNull();
  });
  it('rejects generated names', () => {
    for (const w of ['Q0', 'D12', 'CLK', 'RESET']) expect(signalNameError(w, [])).not.toBeNull();
    expect(signalNameError('Q', [])).toBeNull();
    expect(signalNameError('clk', [])).not.toBeNull();
    expect(signalNameError('q0', [])).not.toBeNull();
  });
  it('rejects taken names case-sensitively', () => {
    expect(signalNameError('TA', ['TA'])).toBe('TA is already used');
    expect(signalNameError('ta', ['TA'])).toBeNull();
  });
});

describe('stateNameError', () => {
  it('accepts ordinary names', () => {
    expect(stateNameError('Idle', ['S0'])).toBeNull();
    expect(stateNameError('a'.repeat(16), [])).toBeNull();
  });
  it('rejects empty, long, multi-line and taken names', () => {
    expect(stateNameError('   ', [])).not.toBeNull();
    expect(stateNameError('a'.repeat(17), [])).not.toBeNull();
    expect(stateNameError('a\nb', [])).not.toBeNull();
    expect(stateNameError('S0', ['S0'])).toBe('S0 is already used');
  });
});

describe('nextStateName', () => {
  it('takes the first free index', () => {
    expect(nextStateName([])).toBe('S0');
    expect(nextStateName(['S0', 'S1'])).toBe('S2');
    expect(nextStateName(['S1', 'S2'])).toBe('S0');
    expect(nextStateName(['S0', 'S2'])).toBe('S1');
  });
});

describe('nextId', () => {
  it('uses the largest suffix plus one', () => {
    expect(nextId('s', [])).toBe('s0');
    expect(nextId('s', ['s0', 's1'])).toBe('s2');
    expect(nextId('s', ['s0', 's5'])).toBe('s6');
  });
  it('ignores ids of other shapes', () => {
    expect(nextId('s', ['a9', 'sx', 's', 's1b'])).toBe('s0');
    expect(nextId('a', ['a2', 's7'])).toBe('a3');
  });
});
