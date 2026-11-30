import type { LessonStep } from '../model/types';

/** Index of the predict step whose answer is step k; undefined when step k is not a paired answer. */
export function predictOf(steps: readonly LessonStep[], k: number): number | undefined {
  return steps[k]?.kind === 'answer' && steps[k - 1]?.kind === 'predict' ? k - 1 : undefined;
}

/**
 * The steps that move, delete and duplicate as one: a predict and its answer,
 * otherwise the step alone. Inclusive start, exclusive end.
 */
export function unitRange(steps: readonly LessonStep[], i: number): [number, number] {
  const p = predictOf(steps, i);
  if (p !== undefined) return [p, i + 1];
  if (steps[i]?.kind === 'predict' && steps[i + 1]?.kind === 'answer') return [i, i + 2];
  return [i, i + 1];
}

/** True when a step may go in at index `at` without landing between a predict and its answer. */
export function canInsertAt(steps: readonly LessonStep[], at: number): boolean {
  return predictOf(steps, at) === undefined;
}

export const emptyAnswer = (): LessonStep => ({ kind: 'answer', prose: '', actions: [] });

/**
 * Every predict directly followed by its answer: an answer with no predict
 * before it becomes a narrate step, a predict with none after it gains an
 * empty one. Returns the input unchanged when nothing needed repair.
 */
export function repairPairs(steps: readonly LessonStep[]): {
  steps: LessonStep[];
  /** Indices of inserted answers in the output, ascending. */
  inserted: number[];
  repaired: boolean;
} {
  const out: LessonStep[] = [];
  const inserted: number[] = [];
  let repaired = false;
  steps.forEach((step, i) => {
    if (step.kind === 'answer' && out[out.length - 1]?.kind !== 'predict') {
      out.push({ ...step, kind: 'narrate' });
      repaired = true;
      return;
    }
    out.push(step);
    if (step.kind === 'predict' && steps[i + 1]?.kind !== 'answer') {
      inserted.push(out.length);
      out.push(emptyAnswer());
      repaired = true;
    }
  });
  return repaired ? { steps: out, inserted, repaired } : { steps: [...steps], inserted, repaired };
}
