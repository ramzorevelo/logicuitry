import type { Lesson, LessonStep } from '../model/types';

/** A little above the ~240 wpm adult average: the class reads along while the teacher talks. */
export const AUTOPLAY_WPM = 280;
export const AUTOPLAY_MIN_SECONDS = 4;
/** Time to look at the board after a step sets inputs, powers or retimes it. */
export const AUTOPLAY_BOARD_SECONDS = 2;
export const AUTOPLAY_MAX_SECONDS = 600;

/** What the countdown does when it runs out; `hold` means there is no countdown at all. */
export type AutoplayMove = 'next' | 'end' | 'hold';

export function wordCount(markdown: string): number {
  return markdown
    .replace(/[*_`#>[\]()]/g, ' ')
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

const changesBoard = (step: LessonStep): boolean =>
  step.actions.some((a) => a.kind !== 'highlight' && a.kind !== 'tab');

function readText(step: LessonStep, predict: LessonStep | undefined): string {
  if (step.kind === 'answer') {
    const right = predict?.choices?.find((c) => c.right)?.text ?? '';
    return `${step.headline ?? ''} ${right} ${step.prose}`;
  }
  const choices = (step.choices ?? []).map((c) => c.text).join(' ');
  return `${step.headline ?? ''} ${step.prose} ${choices}`;
}

/**
 * Seconds a step stays up in autoplay. A pace override wins, then the step's
 * own `seconds`, then reading time. An answer step also reads the right
 * choice, which lives on `predict`, its question step.
 */
export function autoplaySeconds(step: LessonStep, pace = 0, predict?: LessonStep): number {
  if (pace > 0) return pace;
  if (step.seconds !== undefined) {
    return Math.min(AUTOPLAY_MAX_SECONDS, Math.max(1, step.seconds));
  }
  const reading = (wordCount(readText(step, predict)) * 60) / AUTOPLAY_WPM;
  const board = changesBoard(step) ? AUTOPLAY_BOARD_SECONDS : 0;
  return Math.max(AUTOPLAY_MIN_SECONDS, Math.round(reading + board));
}

export function autoplayMove(lesson: Lesson, k: number, waitOnQuestions: boolean): AutoplayMove {
  const current = lesson.steps[k];
  if (!current) return 'end';
  if (current.kind === 'predict' && waitOnQuestions) return 'hold';
  return k < lesson.steps.length - 1 ? 'next' : 'end';
}
