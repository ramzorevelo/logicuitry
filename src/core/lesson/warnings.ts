import type { Lesson, LessonAction, LessonStep } from '../model/types';
import { isOutcomeAction, type LessonBoardView } from './plan';

/** Steps and row indexes are 0-based here; `warningText` shows them 1-based. */
export type LessonWarning =
  | { kind: 'row-past-end'; step: number; index: number }
  | { kind: 'row-changed'; step: number; index: number }
  | { kind: 'row-while-off'; step: number; index: number }
  | { kind: 'no-sequence'; step: number; index: number }
  | { kind: 'highlight-empty'; step: number }
  | { kind: 'missing-component'; step: number; id: string }
  | { kind: 'inside-chip'; step: number; id: string }
  | { kind: 'nothing-to-reveal'; step: number }
  | { kind: 'target-missing'; step: number; id: string; by: PointerRole }
  | { kind: 'target-inside-chip'; step: number; id: string; by: PointerRole }
  | { kind: 'narration-no-part'; step: number }
  | { kind: 'until-before-step'; step: number; until: number }
  | { kind: 'until-past-end'; step: number; until: number }
  | { kind: 'pulse-no-clock'; step: number; clock: string }
  | { kind: 'pulse-while-off'; step: number; clock: string }
  | { kind: 'inputs-empty'; step: number }
  | { kind: 'input-missing'; step: number; id: string }
  | { kind: 'input-not-switch'; step: number; id: string }
  | { kind: 'input-too-wide'; step: number; id: string; value: number; width: number }
  | { kind: 'gate-while-off'; step: number }
  | { kind: 'predict-shows-outcome'; step: number };

/** What points at a part on the board. */
export type PointerRole = 'callout' | 'narration';

const sameValues = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

function rowWarnings(
  step: number,
  action: Extract<LessonAction, { kind: 'row' }>,
  board: LessonBoardView,
  powered: boolean,
): LessonWarning[] {
  const { index } = action;
  const out: LessonWarning[] = [];
  const rows = board.sequence?.rows;
  if (!rows) out.push({ kind: 'no-sequence', step, index });
  else if (index >= rows.length) out.push({ kind: 'row-past-end', step, index });
  else if (action.set && !sameValues(action.set, rows[index]!.set))
    out.push({ kind: 'row-changed', step, index });
  if (!powered) out.push({ kind: 'row-while-off', step, index });
  return out;
}

function highlightWarnings(
  step: number,
  components: readonly string[],
  board: LessonBoardView,
): LessonWarning[] {
  const out: LessonWarning[] = [];
  if (components.length === 0) out.push({ kind: 'highlight-empty', step });
  for (const id of components) {
    if (id.includes('/')) out.push({ kind: 'inside-chip', step, id });
    else if (!board.componentIds.has(id)) out.push({ kind: 'missing-component', step, id });
  }
  return out;
}

function pulseWarnings(
  step: number,
  clock: string,
  board: LessonBoardView,
  powered: boolean,
): LessonWarning[] {
  const out: LessonWarning[] = [];
  const known = board.clockIds ? board.clockIds.has(clock) : board.componentIds.has(clock);
  if (!known) out.push({ kind: 'pulse-no-clock', step, clock });
  if (!powered) out.push({ kind: 'pulse-while-off', step, clock });
  return out;
}

function inputsWarnings(
  step: number,
  set: Readonly<Record<string, number>>,
  board: LessonBoardView,
): LessonWarning[] {
  const ids = Object.keys(set);
  if (ids.length === 0) return [{ kind: 'inputs-empty', step }];
  const out: LessonWarning[] = [];
  for (const id of ids) {
    const width = board.inputWidths?.get(id);
    if (!board.componentIds.has(id)) out.push({ kind: 'input-missing', step, id });
    else if (board.inputWidths && width === undefined)
      out.push({ kind: 'input-not-switch', step, id });
    else if (width !== undefined && width < 32 && set[id]! >= 2 ** width)
      out.push({ kind: 'input-too-wide', step, id, value: set[id]!, width });
  }
  return out;
}

const showsOutcome = (step: LessonStep): boolean =>
  step.kind === 'predict' && step.actions.some((a) => isOutcomeAction(a));

function nothingToReveal(step: LessonStep, answer: LessonStep | undefined): boolean {
  if (step.kind !== 'predict') return false;
  const answered = answer?.kind === 'answer' && answer.prose.trim() !== '';
  return !answered && !(step.choices ?? []).some((c) => c.right);
}

function targetWarnings(
  step: number,
  id: string,
  by: PointerRole,
  board: LessonBoardView,
): LessonWarning[] {
  if (id.includes('/')) return [{ kind: 'target-inside-chip', step, id, by }];
  if (!board.componentIds.has(id)) return [{ kind: 'target-missing', step, id, by }];
  return [];
}

function boardNoteWarnings(
  i: number,
  step: LessonStep,
  stepCount: number,
  board: LessonBoardView,
): LessonWarning[] {
  const out: LessonWarning[] = [];
  const narr = step.narr;
  if (narr?.at === 'callout') {
    if (narr.part) out.push(...targetWarnings(i, narr.part, 'narration', board));
    else out.push({ kind: 'narration-no-part', step: i });
  }
  for (const a of step.annots ?? []) {
    if (a.kind === 'callout') out.push(...targetWarnings(i, a.part, 'callout', board));
    if (a.until === undefined) continue;
    if (a.until < i) out.push({ kind: 'until-before-step', step: i, until: a.until });
    else if (a.until >= stepCount) out.push({ kind: 'until-past-end', step: i, until: a.until });
  }
  return out;
}

/** Flags for the editor and the runner; a lesson with warnings still plays. */
export function lessonWarnings(lesson: Lesson, board: LessonBoardView): LessonWarning[] {
  const out: LessonWarning[] = [];
  let powered = false;
  lesson.steps.forEach((step, i) => {
    for (const action of step.actions) {
      if (action.kind === 'power') powered = action.on;
      else if (action.kind === 'row') out.push(...rowWarnings(i, action, board, powered));
      else if (action.kind === 'pulse') out.push(...pulseWarnings(i, action.clock, board, powered));
      else if (action.kind === 'inputs') out.push(...inputsWarnings(i, action.set, board));
      else if (action.kind === 'gate' && !powered) out.push({ kind: 'gate-while-off', step: i });
      else if (action.kind === 'highlight')
        out.push(...highlightWarnings(i, action.components, board));
    }
    if (showsOutcome(step)) out.push({ kind: 'predict-shows-outcome', step: i });
    if (nothingToReveal(step, lesson.steps[i + 1]))
      out.push({ kind: 'nothing-to-reveal', step: i });
    out.push(...boardNoteWarnings(i, step, lesson.steps.length, board));
  });
  return out;
}

/** User-visible text, with 1-based row numbers. */
export function warningText(w: LessonWarning): string {
  switch (w.kind) {
    case 'row-past-end':
      return `Row ${w.index + 1} is past the end of the board's sequence`;
    case 'row-changed':
      return `Row ${w.index + 1} changed since this lesson was written`;
    case 'row-while-off':
      return `Row ${w.index + 1} is applied while the board is off`;
    case 'no-sequence':
      return `The board has no sequence for row ${w.index + 1}`;
    case 'highlight-empty':
      return 'Highlight names no parts';
    case 'missing-component':
      return `Part ${w.id} is no longer on the board`;
    case 'inside-chip':
      return `Part ${w.id} is inside a chip; highlight the chip instead`;
    case 'nothing-to-reveal':
      return 'Nothing to reveal: write the answer or mark a right choice';
    case 'target-missing':
      return `${pointerName(w.by)} points at ${w.id}, which is no longer on the board`;
    case 'target-inside-chip':
      return `${pointerName(w.by)} points at ${w.id} inside a chip; point at the chip instead`;
    case 'narration-no-part':
      return 'Narration shows as a callout but names no part';
    case 'until-before-step':
      return `A note ends at step ${w.until + 1}, before its own step`;
    case 'until-past-end':
      return `A note lasts until step ${w.until + 1}, past the last step`;
    case 'pulse-no-clock':
      return w.clock
        ? `Clock pulse names ${w.clock}, which is not a clock on the board`
        : 'Clock pulse names no clock';
    case 'pulse-while-off':
      return 'Clock pulse while the board is off';
    case 'inputs-empty':
      return 'Set inputs names no inputs';
    case 'input-missing':
      return `Input ${w.id} is no longer on the board`;
    case 'input-not-switch':
      return `${w.id} is not a toggle, button or SPDT switch on the board`;
    case 'input-too-wide':
      return `Input ${w.id} is ${w.width} ${w.width === 1 ? 'bit' : 'bits'} wide; ${w.value} does not fit`;
    case 'gate-while-off':
      return 'Gate step while the board is off';
    case 'predict-shows-outcome':
      return 'The question steps the board, so the class sees the outcome before predicting: move the step or pulse to the answer';
  }
}

const pointerName = (by: PointerRole): string => (by === 'callout' ? 'A callout' : 'The narration');
