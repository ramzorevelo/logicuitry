import { describe, expect, it } from 'vitest';
import { tapTarget } from './tapTarget';

describe('tapTarget', () => {
  it('names a state or an arrow as hit', () => {
    expect(tapTarget({ kind: 'state', id: 's0' })).toEqual({ kind: 'state', id: 's0' });
    expect(tapTarget({ kind: 'arrow', id: 'a0' })).toEqual({ kind: 'arrow', id: 'a0' });
    expect(tapTarget(null)).toBeNull();
  });

  it('counts the bend or loop handle over a selected arrow label as that arrow', () => {
    expect(tapTarget({ kind: 'handle', id: 'a0', handle: 'bend' })).toEqual({
      kind: 'arrow',
      id: 'a0',
    });
    expect(tapTarget({ kind: 'handle', id: 'a1', handle: 'loop' })).toEqual({
      kind: 'arrow',
      id: 'a1',
    });
  });

  it('names nothing for an end handle on a rim', () => {
    expect(tapTarget({ kind: 'handle', id: 'a0', handle: 'from' })).toBeNull();
    expect(tapTarget({ kind: 'handle', id: 'a0', handle: 'to' })).toBeNull();
  });
});
