import { describe, expect, it } from 'vitest';
import {
  continuesCycle,
  hoverPick,
  keyTargets,
  keptCandidate,
  nextCandidate,
  rankHandles,
  type HandleHit,
} from './selectionCycle';

const hit = (kind: HandleHit['kind'], id: string, d: number, wireIds = [id]): HandleHit => ({
  kind,
  id,
  wireIds,
  d,
});

describe('rankHandles', () => {
  it('the nearest handle wins across wires', () => {
    const ranked = rankHandles([hit('segment', 'w1', 9), hit('segment', 'w2', 2)]);
    expect(ranked.map((h) => h.id)).toEqual(['w2', 'w1']);
  });

  it('a junction beats the wires it joins even when a leg is nearer', () => {
    const ranked = rankHandles([hit('segment', 'w1', 0), hit('junction', 'j1', 6, ['w1', 'w2'])]);
    expect(ranked[0]!.id).toBe('j1');
  });

  it('a junction does not beat a nearer wire it is not on', () => {
    const ranked = rankHandles([hit('junction', 'j1', 10, ['w1']), hit('segment', 'w9', 1)]);
    expect(ranked[0]!.id).toBe('w9');
  });

  it('a bend beats its own leg, but not a nearer neighbouring wire', () => {
    expect(rankHandles([hit('segment', 'w1', 0), hit('corner', 'w1', 11)])[0]!.kind).toBe('corner');
    expect(rankHandles([hit('corner', 'w2', 11), hit('segment', 'w1', 1)])[0]!.id).toBe('w1');
  });

  it('a free end and a bus badge beat their own wire body', () => {
    expect(rankHandles([hit('segment', 'w1', 0), hit('freeEnd', 'w1', 8)])[0]!.kind).toBe(
      'freeEnd',
    );
    expect(rankHandles([hit('segment', 'w1', 0), hit('busLabel', 'w1', 8)])[0]!.kind).toBe(
      'busLabel',
    );
  });

  it('a tie goes by kind', () => {
    expect(rankHandles([hit('segment', 'w1', 3), hit('corner', 'w2', 3)])[0]!.id).toBe('w2');
  });

  it('lists each selectable id once, its best handle first', () => {
    const ranked = rankHandles([
      hit('segment', 'w1', 1),
      hit('corner', 'w1', 5),
      hit('segment', 'w2', 3),
    ]);
    expect(ranked.map((h) => `${h.kind}:${h.id}`)).toEqual(['corner:w1', 'segment:w2']);
  });

  it('is empty for no hits', () => {
    expect(rankHandles([])).toEqual([]);
  });
});

describe('click cycling', () => {
  it('a selected candidate keeps the press, whatever sits above it', () => {
    expect(keptCandidate(['and1', 'w1'], new Set(['w1']))).toBe('w1');
    expect(keptCandidate(['and1', 'w1'], new Set(['x']))).toBeUndefined();
  });

  it('continues only at the same spot with the cycled item still the selection', () => {
    const cycle = { at: { x: 100, y: 100 }, id: 'and1' };
    expect(continuesCycle(cycle, { x: 103, y: 101 }, 6, new Set(['and1']))).toBe(true);
    expect(continuesCycle(cycle, { x: 120, y: 100 }, 6, new Set(['and1']))).toBe(false);
    expect(continuesCycle(cycle, { x: 100, y: 100 }, 6, new Set(['w1']))).toBe(false);
    expect(continuesCycle(cycle, { x: 100, y: 100 }, 6, new Set(['and1', 'w1']))).toBe(false);
    expect(continuesCycle(null, { x: 100, y: 100 }, 6, new Set(['and1']))).toBe(false);
  });

  it('steps through every candidate and wraps', () => {
    const ids = ['and1', 'w1', 'lbl'];
    expect(nextCandidate(ids, 'and1')).toBe('w1');
    expect(nextCandidate(ids, 'w1')).toBe('lbl');
    expect(nextCandidate(ids, 'lbl')).toBe('and1');
    expect(nextCandidate(ids, 'gone')).toBe('and1');
    expect(nextCandidate([], 'and1')).toBeUndefined();
  });
});

describe('hover and keys', () => {
  it('hover prefers the selected candidate under the cursor', () => {
    expect(hoverPick(['pu1', 'w4'], new Set(['w4']))).toBe('w4');
    expect(hoverPick(['pu1', 'w4'], new Set())).toBe('pu1');
    expect(hoverPick([], new Set())).toBeUndefined();
  });

  it('keys act on the selection when the hovered item is in it', () => {
    expect(keyTargets('w4', new Set(['w4']))).toBeUndefined();
    expect(keyTargets('pu1', new Set(['w4']))).toEqual(new Set(['pu1']));
    expect(keyTargets(null, new Set(['w4']))).toBeUndefined();
  });
});
