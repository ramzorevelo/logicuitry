import { describe, expect, it } from 'vitest';
import type { LessonStep, LessonStepKind } from '../model/types';
import { canInsertAt, emptyAnswer, predictOf, repairPairs, unitRange } from './pairs';

const step = (kind: LessonStepKind, prose: string = kind): LessonStep => ({
  kind,
  prose,
  actions: [],
});
const stepsOf = (...kinds: LessonStepKind[]) => kinds.map((k) => step(k));
const kinds = (steps: LessonStep[]) => steps.map((s) => s.kind);

describe('predictOf', () => {
  const steps = stepsOf('narrate', 'predict', 'answer', 'answer');

  it('names the predict right before a paired answer', () => {
    expect(predictOf(steps, 2)).toBe(1);
  });

  it('is undefined for a non-answer, an orphan answer, an answer first and out of range', () => {
    expect(predictOf(steps, 1)).toBeUndefined();
    expect(predictOf(steps, 3)).toBeUndefined();
    expect(predictOf(stepsOf('answer'), 0)).toBeUndefined();
    expect(predictOf(steps, 9)).toBeUndefined();
  });
});

describe('unitRange', () => {
  const steps = stepsOf('narrate', 'predict', 'answer', 'predict');

  it('covers a predict and its answer from either step', () => {
    expect(unitRange(steps, 1)).toEqual([1, 3]);
    expect(unitRange(steps, 2)).toEqual([1, 3]);
  });

  it('is the step alone otherwise, a last predict with no answer included', () => {
    expect(unitRange(steps, 0)).toEqual([0, 1]);
    expect(unitRange(steps, 3)).toEqual([3, 4]);
  });
});

describe('canInsertAt', () => {
  const steps = stepsOf('predict', 'answer', 'narrate');

  it('refuses only the slot between a predict and its answer', () => {
    expect([0, 1, 2, 3].map((at) => canInsertAt(steps, at))).toEqual([true, false, true, true]);
  });
});

describe('emptyAnswer', () => {
  it('is a blank answer step, a fresh object each call', () => {
    expect(emptyAnswer()).toEqual({ kind: 'answer', prose: '', actions: [] });
    expect(emptyAnswer()).not.toBe(emptyAnswer());
  });
});

describe('repairPairs', () => {
  it('leaves paired steps unchanged, in a copy of the array', () => {
    const steps = stepsOf('narrate', 'predict', 'answer');
    const r = repairPairs(steps);
    expect(r).toEqual({ steps, inserted: [], repaired: false });
    expect(r.steps).not.toBe(steps);
  });

  it('gives each of two predicts in a row its own answer', () => {
    const r = repairPairs(stepsOf('predict', 'predict', 'answer'));
    expect(kinds(r.steps)).toEqual(['predict', 'answer', 'predict', 'answer']);
    expect(r.inserted).toEqual([1]);
    expect(r.repaired).toBe(true);
  });

  it('makes an answer first a narrate step, keeping its prose', () => {
    const r = repairPairs([step('answer', 'why'), step('narrate')]);
    expect(r.steps[0]).toEqual({ kind: 'narrate', prose: 'why', actions: [] });
    expect(r.inserted).toEqual([]);
    expect(r.repaired).toBe(true);
  });

  it('makes a second answer after a pair a narrate step', () => {
    const r = repairPairs(stepsOf('predict', 'answer', 'answer'));
    expect(kinds(r.steps)).toEqual(['predict', 'answer', 'narrate']);
  });

  it('adds an answer after a last predict', () => {
    const r = repairPairs(stepsOf('narrate', 'predict'));
    expect(kinds(r.steps)).toEqual(['narrate', 'predict', 'answer']);
    expect(r.inserted).toEqual([2]);
  });

  it('does not mutate the input', () => {
    const steps = stepsOf('answer', 'predict');
    const before = structuredClone(steps);
    repairPairs(steps);
    expect(steps).toEqual(before);
  });
});
