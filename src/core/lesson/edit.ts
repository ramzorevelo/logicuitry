import type {
  Lesson,
  LessonAction,
  LessonDockTab,
  LessonStep,
  NarrationPlacement,
  SequenceRow,
  TimingMode,
} from '../model/types';
import type { LessonWarning } from './warnings';
import {
  annotationIds,
  deletedRange,
  insertedRange,
  nextAnnotationId,
  permuted,
  remapUntils,
  withUntil,
} from './annotations';
import { canInsertAt, emptyAnswer, unitRange } from './pairs';
import { isOutcomeAction } from './plan';

// Every edit returns a new lesson and never mutates its input, so a snapshot is an undo entry.

/** An answer step comes with its predict step, never on its own. */
export type EditableKind = 'narrate' | 'predict';

export function newStep(kind: EditableKind): LessonStep {
  return kind === 'predict'
    ? { kind, prose: '', actions: [], choices: [] }
    : { kind, prose: '', actions: [] };
}

/** Lower-case words joined by hyphens; never empty. */
export function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'untitled'
  );
}

/** `base`, or `base-2`, `base-3`... whichever is free first. */
export function uniqueId(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

export function newLesson(boardId: string, takenIds: ReadonlySet<string>): Lesson {
  const title = 'Untitled lesson';
  return {
    format: 'lcir.lesson',
    formatVersion: 6,
    id: uniqueId(slugify(title), takenIds),
    title,
    workbench: 'circuit',
    board: boardId,
    steps: [newStep('narrate')],
  };
}

const withSteps = (lesson: Lesson, steps: LessonStep[]): Lesson => ({ ...lesson, steps });

export function updateStep(lesson: Lesson, i: number, fn: (s: LessonStep) => LessonStep): Lesson {
  const step = lesson.steps[i];
  if (!step) return lesson;
  return withSteps(
    lesson,
    lesson.steps.map((s, k) => (k === i ? fn(step) : s)),
  );
}

/**
 * Puts `unit` in at `at` as one block; refused (lesson unchanged) between a
 * predict and its answer. Existing `until`s keep pointing at the same steps;
 * the unit's own are left as given.
 */
function insertUnit(lesson: Lesson, at: number, unit: readonly LessonStep[]): Lesson {
  const where = Math.max(0, Math.min(at, lesson.steps.length));
  if (!canInsertAt(lesson.steps, where)) return lesson;
  const steps = remapUntils(lesson.steps, insertedRange(where, unit.length));
  steps.splice(where, 0, ...unit);
  return withSteps(lesson, steps);
}

/** A predict comes with an empty answer; a lone answer is refused. */
export function insertStep(lesson: Lesson, at: number, step: LessonStep): Lesson {
  if (step.kind === 'answer') return lesson;
  return insertUnit(lesson, at, step.kind === 'predict' ? [step, emptyAnswer()] : [step]);
}

/** Removes the step's unit, a predict with its answer; null when nothing would be left. */
export function deleteStep(lesson: Lesson, i: number): Lesson | null {
  if (!lesson.steps[i]) return null;
  const [start, end] = unitRange(lesson.steps, i);
  if (lesson.steps.length - (end - start) < 1) return null;
  return withSteps(
    lesson,
    remapUntils(lesson.steps, deletedRange(start, end - start)).filter(
      (_, k) => k < start || k >= end,
    ),
  );
}

/**
 * Copies the step's unit right after it. The copies get fresh annotation ids
 * and keep only the annotations that ended inside the original unit, shifted
 * with it: the others already show on the copies.
 */
export function duplicateStep(lesson: Lesson, i: number): Lesson {
  if (!lesson.steps[i]) return lesson;
  const [start, end] = unitRange(lesson.steps, i);
  const len = end - start;
  const taken = annotationIds(lesson);
  const copies = lesson.steps.slice(start, end).map((step, j) => {
    const copy = structuredClone(step);
    if (!copy.annots) return copy;
    const own = start + j;
    copy.annots = copy.annots
      .filter((a) => (a.until ?? own) < end)
      .map((a) =>
        withUntil({ ...a, id: nextAnnotationId(taken) }, own + len, (a.until ?? own) + len),
      );
    if (copy.annots.length === 0) delete copy.annots;
    return copy;
  });
  return insertUnit(lesson, end, copies);
}

/**
 * Moves the unit holding step `from` so its first step ends up at `to`. A target between a
 * predict and its answer snaps past that pair, in the direction of the move.
 */
export function moveStep(lesson: Lesson, from: number, to: number): Lesson {
  const n = lesson.steps.length;
  if (from === to || from < 0 || from >= n || to < 0 || to >= n) return lesson;
  const [start, end] = unitRange(lesson.steps, from);
  const order = lesson.steps.map((_, k) => k);
  const unit = order.splice(start, end - start);
  const rest = order.map((k) => lesson.steps[k]!);
  let at = Math.min(to, rest.length);
  if (!canInsertAt(rest, at)) at += to > start ? 1 : -1;
  if (at === start) return lesson;
  order.splice(at, 0, ...unit);
  const steps = remapUntils(lesson.steps, permuted(order));
  return withSteps(
    lesson,
    order.map((k) => steps[k]!),
  );
}

function withoutPredictFields(step: LessonStep): LessonStep {
  const rest = { ...step };
  delete rest.choices;
  delete rest.revealFreely;
  return rest;
}

/**
 * Narrate or widget to predict gains an empty answer after it; predict to
 * narrate turns its answer into a narrate step, prose and actions kept, and
 * drops its choices and revealFreely. An answer's kind is never set.
 */
export function setStepKind(lesson: Lesson, k: number, kind: EditableKind): Lesson {
  const step = lesson.steps[k];
  if (!step || step.kind === kind || step.kind === 'answer') return lesson;
  if (kind === 'predict') {
    const steps = remapUntils(lesson.steps, insertedRange(k + 1, 1));
    steps.splice(k, 1, { ...steps[k]!, kind, choices: step.choices ?? [] }, emptyAnswer());
    return withSteps(lesson, steps);
  }
  const hasAnswer = lesson.steps[k + 1]?.kind === 'answer';
  return withSteps(
    lesson,
    lesson.steps.map((s, i): LessonStep => {
      if (i === k) return { ...withoutPredictFields(s), kind };
      if (i === k + 1 && hasAnswer) return { ...s, kind: 'narrate' };
      return s;
    }),
  );
}

/**
 * The fix for a question that shows its own outcome: those actions open the answer, in order,
 * with the rows and Set inputs left pending for a Gate steps, so the question stays settled.
 */
export function moveOutcomeActionsToAnswer(lesson: Lesson, k: number): Lesson {
  const predict = lesson.steps[k];
  const answer = lesson.steps[k + 1];
  if (predict?.kind !== 'predict' || answer?.kind !== 'answer') return lesson;
  const lastGate = predict.actions.map((a) => a.kind).lastIndexOf('gate');
  const moves = (a: LessonAction, i: number): boolean =>
    isOutcomeAction(a) || (i < lastGate && (a.kind === 'row' || a.kind === 'inputs'));
  const moved = predict.actions.filter(moves);
  if (moved.length === 0) return lesson;
  const kept = predict.actions.filter((a, i) => !moves(a, i));
  return withSteps(
    lesson,
    lesson.steps.map((s, i) => {
      if (i === k) return { ...s, actions: kept };
      if (i === k + 1) return { ...s, actions: [...moved, ...s.actions] };
      return s;
    }),
  );
}

/** The row's values ride along so a later edit of that row is caught. */
export function rowAction(index: number, rows: readonly SequenceRow[]): LessonAction {
  const row = rows[index];
  return { kind: 'row', index, ...(row ? { set: [...row.set] } : {}) };
}

export type NewActionKind = LessonAction['kind'];

/**
 * A fresh action of `kind`: a row is the one after the last row applied before
 * it (clamped to the sequence); inputs start empty, for the author to pick.
 */
export function defaultAction(
  kind: NewActionKind,
  rows: readonly SequenceRow[],
  lastRow: number,
  clockIds: readonly string[] = [],
): LessonAction {
  switch (kind) {
    case 'row':
      return rowAction(Math.max(0, Math.min(rows.length - 1, lastRow + 1)), rows);
    case 'inputs':
      return { kind, set: {} };
    case 'gate':
      return { kind, n: 1 };
    case 'power':
      return { kind, on: true };
    case 'timing':
      return { kind, mode: 'datasheet' satisfies TimingMode };
    case 'highlight':
      return { kind, components: [] };
    case 'tab':
      return { kind, tab: 'waveform' satisfies LessonDockTab };
    case 'pulse':
      return { kind, clock: clockIds[0] ?? '' };
  }
}

/** The index of the last row applied by steps 0 to k, step k included; -1 for none. */
export function lastRowBefore(lesson: Lesson, k: number): number {
  let last = -1;
  for (const step of lesson.steps.slice(0, k + 1))
    for (const a of step.actions) if (a.kind === 'row') last = a.index;
  return last;
}

export function moveAction(step: LessonStep, from: number, to: number): LessonStep {
  const n = step.actions.length;
  if (from === to || from < 0 || from >= n || to < 0 || to >= n) return step;
  const actions = step.actions.slice();
  const [moved] = actions.splice(from, 1);
  actions.splice(to, 0, moved!);
  return { ...step, actions };
}

/** An emptied field leaves the step, so clearing it is no change against a file without it. */
export function withStepText(
  step: LessonStep,
  field: 'headline' | 'notes',
  text: string,
): LessonStep {
  const rest = { ...step };
  delete rest[field];
  return text === '' ? rest : { ...rest, [field]: text };
}

/** Panel is where narration goes anyway, so it is stored as no placement at all. */
export function withNarration(step: LessonStep, at: NarrationPlacement, part?: string): LessonStep {
  const rest = { ...step };
  delete rest.narr;
  if (at === 'panel') return rest;
  if (at === 'caption') return { ...rest, narr: { at } };
  return { ...rest, narr: part ? { at, part } : { at } };
}

export function withRevealFreely(step: LessonStep, on: boolean): LessonStep {
  const rest = { ...step };
  delete rest.revealFreely;
  return on && step.kind === 'predict' ? { ...rest, revealFreely: true } : rest;
}

export function removeAction(step: LessonStep, i: number): LessonStep {
  return { ...step, actions: step.actions.filter((_, k) => k !== i) };
}

export function replaceAction(step: LessonStep, i: number, action: LessonAction): LessonStep {
  return { ...step, actions: step.actions.map((a, k) => (k === i ? action : a)) };
}

/**
 * Toggles ids in a highlight action as one: all removed when every one is
 * already in, else the missing ones appended. Picking order is kept.
 */
export function toggleHighlight(components: readonly string[], ids: readonly string[]): string[] {
  const all = ids.length > 0 && ids.every((id) => components.includes(id));
  if (all) return components.filter((c) => !ids.includes(c));
  return [...components, ...ids.filter((id) => !components.includes(id))];
}

const sameRow = (a: SequenceRow, b: SequenceRow): boolean =>
  a === b ||
  (a.set.length === b.set.length &&
    a.set.every((v, i) => v === b.set[i]) &&
    (a.note ?? '') === (b.note ?? '') &&
    JSON.stringify(a.expect ?? []) === JSON.stringify(b.expect ?? []));

/**
 * A single row inserted or deleted between two versions of a sequence, found
 * by the first row that differs; anything else (an edit, a reorder, several
 * rows at once) is not a renumbering.
 */
export function rowShift(
  before: readonly SequenceRow[],
  after: readonly SequenceRow[],
): { at: number; delta: 1 | -1 } | null {
  const delta = after.length - before.length;
  if (delta !== 1 && delta !== -1) return null;
  const longer = delta === 1 ? after : before;
  const shorter = delta === 1 ? before : after;
  let at = 0;
  while (at < shorter.length && sameRow(shorter[at]!, longer[at]!)) at++;
  for (let i = at; i < shorter.length; i++) if (!sameRow(shorter[i]!, longer[i + 1]!)) return null;
  return { at, delta };
}

/**
 * Row references after a sequence row insert or delete. A reference to the
 * deleted row keeps its index, so its saved values flag it as changed.
 */
export function renumberRows(lesson: Lesson, shift: { at: number; delta: 1 | -1 }): Lesson {
  let touched = false;
  const steps = lesson.steps.map((step) => {
    let changed = false;
    const actions = step.actions.map((a): LessonAction => {
      if (a.kind !== 'row') return a;
      const moves = shift.delta === 1 ? a.index >= shift.at : a.index > shift.at;
      if (!moves) return a;
      changed = true;
      return { ...a, index: a.index + shift.delta };
    });
    if (!changed) return step;
    touched = true;
    return { ...step, actions };
  });
  return touched ? withSteps(lesson, steps) : lesson;
}

/** 1-based numbers of the steps that carry at least one warning, ascending. */
export function flaggedSteps(warnings: readonly LessonWarning[]): number[] {
  return [...new Set(warnings.map((w) => w.step + 1))].sort((a, b) => a - b);
}

export function playWarningText(flagged: readonly number[]): string {
  const n = flagged.length;
  return `Playing with ${n} flagged ${n === 1 ? 'step' : 'steps'} (${flagged.join(', ')}): a missing row is skipped and announced as missing`;
}
