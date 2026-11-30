import { describe, expect, it } from 'vitest';
import type { Lesson, LessonAction, LessonStep, SequenceRow } from '../model/types';
import {
  defaultAction,
  deleteStep,
  duplicateStep,
  flaggedSteps,
  insertStep,
  lastRowBefore,
  moveAction,
  moveOutcomeActionsToAnswer,
  moveStep,
  newLesson,
  newStep,
  playWarningText,
  removeAction,
  renumberRows,
  rowAction,
  rowShift,
  setStepKind,
  withNarration,
  withRevealFreely,
  withStepText,
  slugify,
  toggleHighlight,
  uniqueId,
  updateStep,
} from './edit';

const narrate = (prose: string, ...actions: LessonAction[]): LessonStep => ({
  kind: 'narrate',
  prose,
  actions,
});
const lessonOf = (...steps: LessonStep[]): Lesson => ({
  format: 'lcir.lesson',
  formatVersion: 6,
  id: 'l',
  title: 'L',
  workbench: 'circuit',
  board: 'b',
  steps,
});
const rows: SequenceRow[] = [{ set: [0, 0] }, { set: [1, 0] }, { set: [1, 1], note: 'both' }];
const proseOf = (l: Lesson) => l.steps.map((s) => s.prose);

describe('ids and names', () => {
  it('slugifies a title, never to an empty string', () => {
    expect(slugify('ALU flags: when is V set?')).toBe('alu-flags-when-is-v-set');
    expect(slugify('  ---  ')).toBe('untitled');
  });

  it('picks the first free id', () => {
    expect(uniqueId('a', new Set())).toBe('a');
    expect(uniqueId('a', new Set(['a', 'a-2']))).toBe('a-3');
  });

  it('a new lesson names its board and has one narrate step', () => {
    const l = newLesson('board-1', new Set(['untitled-lesson']));
    expect(l.board).toBe('board-1');
    expect(l.id).toBe('untitled-lesson-2');
    expect(l.steps).toEqual([newStep('narrate')]);
  });
});

describe('step list edits', () => {
  const base = lessonOf(narrate('a'), narrate('b'), narrate('c'));

  it('never mutates the lesson it was given', () => {
    const frozen = structuredClone(base);
    insertStep(base, 1, newStep('predict'));
    deleteStep(base, 0);
    duplicateStep(base, 0);
    moveStep(base, 0, 2);
    updateStep(base, 1, (s) => ({ ...s, prose: 'x' }));
    expect(base).toEqual(frozen);
  });

  it('inserts after the selection', () => {
    expect(proseOf(insertStep(base, 2, narrate('new')))).toEqual(['a', 'b', 'new', 'c']);
  });

  it('keeps at least one step', () => {
    expect(deleteStep(lessonOf(narrate('only')), 0)).toBeNull();
    expect(proseOf(deleteStep(base, 1)!)).toEqual(['a', 'c']);
  });

  it('duplicates a deep copy right after the original', () => {
    const src = lessonOf(narrate('a', { kind: 'highlight', components: ['x'] }));
    const dup = duplicateStep(src, 0);
    expect(dup.steps).toHaveLength(2);
    expect(dup.steps[1]).toEqual(dup.steps[0]);
    expect(dup.steps[1]!.actions).not.toBe(dup.steps[0]!.actions);
  });

  it('moves a step to its target index and ignores out-of-range moves', () => {
    expect(proseOf(moveStep(base, 0, 2))).toEqual(['b', 'c', 'a']);
    expect(proseOf(moveStep(base, 2, 0))).toEqual(['c', 'a', 'b']);
    expect(moveStep(base, 0, 3)).toBe(base);
    expect(moveStep(base, -1, 0)).toBe(base);
  });
});

const predictStep = (prose: string, ...actions: LessonAction[]): LessonStep => ({
  kind: 'predict',
  prose,
  actions,
  choices: [{ text: 'x', right: true }],
});
const answerStep = (prose: string, ...actions: LessonAction[]): LessonStep => ({
  kind: 'answer',
  prose,
  actions,
});
const kindsOf = (l: Lesson) => l.steps.map((s) => s.kind[0]).join('');

describe('pair edits', () => {
  // n0, p1+a2, n3, p4+a5
  const paired = lessonOf(
    narrate('n0'),
    predictStep('p1'),
    answerStep('a2'),
    narrate('n3'),
    predictStep('p4'),
    answerStep('a5'),
  );

  it('inserting a predict brings an empty answer', () => {
    const out = insertStep(paired, 1, newStep('predict'));
    expect(kindsOf(out)).toBe('npapanpa');
    expect(out.steps[2]).toEqual({ kind: 'answer', prose: '', actions: [] });
  });

  it('refuses an insert between a predict and its answer, and a lone answer', () => {
    expect(insertStep(paired, 2, narrate('x'))).toBe(paired);
    expect(insertStep(paired, 3, answerStep('x'))).toBe(paired);
    expect(proseOf(insertStep(paired, 3, narrate('x')))).toEqual([
      'n0',
      'p1',
      'a2',
      'x',
      'n3',
      'p4',
      'a5',
    ]);
  });

  it('deletes a predict with its answer, from either step', () => {
    expect(proseOf(deleteStep(paired, 1)!)).toEqual(['n0', 'n3', 'p4', 'a5']);
    expect(proseOf(deleteStep(paired, 2)!)).toEqual(['n0', 'n3', 'p4', 'a5']);
    expect(deleteStep(lessonOf(predictStep('p'), answerStep('a')), 1)).toBeNull();
  });

  it('duplicates the whole pair after itself', () => {
    expect(proseOf(duplicateStep(paired, 2))).toEqual([
      'n0',
      'p1',
      'a2',
      'p1',
      'a2',
      'n3',
      'p4',
      'a5',
    ]);
  });

  it('moves a pair as one, past a single step', () => {
    expect(proseOf(moveStep(paired, 1, 2))).toEqual(['n0', 'n3', 'p1', 'a2', 'p4', 'a5']);
    expect(proseOf(moveStep(paired, 2, 0))).toEqual(['p1', 'a2', 'n0', 'n3', 'p4', 'a5']);
  });

  it('never lands inside another pair: snaps past it in the move direction', () => {
    // Down onto the a5 slot would split p4 and a5, so n3 goes after a5.
    expect(proseOf(moveStep(paired, 3, 4))).toEqual(['n0', 'p1', 'a2', 'p4', 'a5', 'n3']);
    // Up onto the a2 slot goes before p1.
    expect(proseOf(moveStep(paired, 3, 2))).toEqual(['n0', 'n3', 'p1', 'a2', 'p4', 'a5']);
    expect(proseOf(moveStep(paired, 1, 3))).toEqual(['n0', 'n3', 'p4', 'a5', 'p1', 'a2']);
  });

  it('a move that lands where the unit already is changes nothing', () => {
    expect(moveStep(paired, 2, 1)).toBe(paired);
    expect(moveStep(paired, 2, 2)).toBe(paired);
  });

  it('every move keeps each predict directly before its answer', () => {
    const ok = (l: Lesson) =>
      l.steps.every(
        (s, i) =>
          (s.kind !== 'predict' || l.steps[i + 1]?.kind === 'answer') &&
          (s.kind !== 'answer' || l.steps[i - 1]?.kind === 'predict'),
      );
    for (let from = 0; from < paired.steps.length; from++)
      for (let to = 0; to < paired.steps.length; to++)
        expect(ok(moveStep(paired, from, to))).toBe(true);
  });
});

describe('setStepKind', () => {
  it('narrate to predict inserts an empty answer after it', () => {
    const out = setStepKind(lessonOf(narrate('a'), narrate('b')), 0, 'predict');
    expect(kindsOf(out)).toBe('pan');
    expect(out.steps[0]).toMatchObject({ kind: 'predict', prose: 'a', choices: [] });
  });

  it('predict to narrate turns its answer into a narrate step, prose and actions kept', () => {
    const l = lessonOf(
      { ...predictStep('q', { kind: 'power', on: true }), revealFreely: true },
      answerStep('because', { kind: 'row', index: 1 }),
    );
    const out = setStepKind(l, 0, 'narrate');
    expect(out.steps).toEqual([
      { kind: 'narrate', prose: 'q', actions: [{ kind: 'power', on: true }] },
      { kind: 'narrate', prose: 'because', actions: [{ kind: 'row', index: 1 }] },
    ]);
  });

  it('never sets an answer step, and a same-kind switch is no change', () => {
    const l = lessonOf(predictStep('q'), answerStep('a'));
    expect(setStepKind(l, 1, 'narrate')).toBe(l);
    expect(setStepKind(l, 0, 'predict')).toBe(l);
  });
});

describe('moveOutcomeActionsToAnswer', () => {
  it('moves gate and pulse, with the input changes pending for the gate, to the answer', () => {
    const gate: LessonAction = { kind: 'gate', n: 2 };
    const pulse: LessonAction = { kind: 'pulse', clock: 'clk' };
    const pending: LessonAction = { kind: 'row', index: 0 };
    const l = lessonOf(
      predictStep('q', pending, gate, { kind: 'highlight', components: ['y'] }, pulse),
      answerStep('a', { kind: 'tab', tab: 'checks' }),
    );
    const out = moveOutcomeActionsToAnswer(l, 0);
    expect(out.steps[0]!.actions.map((a) => a.kind)).toEqual(['highlight']);
    expect(out.steps[1]!.actions).toEqual([pending, gate, pulse, { kind: 'tab', tab: 'checks' }]);
  });

  it('keeps setup that comes after the last gate on the question', () => {
    const gate: LessonAction = { kind: 'gate', n: 1 };
    const setup: LessonAction = { kind: 'inputs', set: { a: 1 } };
    const l = lessonOf(predictStep('q', gate, setup), answerStep('a'));
    const out = moveOutcomeActionsToAnswer(l, 0);
    expect(out.steps[0]!.actions).toEqual([setup]);
    expect(out.steps[1]!.actions).toEqual([gate]);
  });

  it('is no change without such actions or off a pair', () => {
    const l = lessonOf(predictStep('q', { kind: 'row', index: 0 }), answerStep('a'), narrate('n'));
    expect(moveOutcomeActionsToAnswer(l, 0)).toBe(l);
    expect(moveOutcomeActionsToAnswer(l, 2)).toBe(l);
  });
});

describe('actions', () => {
  it('a row action stores the row values', () => {
    expect(rowAction(2, rows)).toEqual({ kind: 'row', index: 2, set: [1, 1] });
  });

  it('a new row follows the last applied one, clamped', () => {
    expect(defaultAction('row', rows, 0)).toMatchObject({ index: 1 });
    expect(defaultAction('row', rows, 5)).toMatchObject({ index: 2 });
    expect(defaultAction('highlight', rows, -1)).toEqual({ kind: 'highlight', components: [] });
  });

  it('a new pulse takes the first clock; inputs start empty; a gate steps once', () => {
    expect(defaultAction('pulse', rows, 0, ['clk', 'c2'])).toEqual({ kind: 'pulse', clock: 'clk' });
    expect(defaultAction('pulse', rows, 0)).toEqual({ kind: 'pulse', clock: '' });
    expect(defaultAction('inputs', rows, 0)).toEqual({ kind: 'inputs', set: {} });
    expect(defaultAction('gate', rows, 0)).toEqual({ kind: 'gate', n: 1 });
  });

  it('finds the last row applied up to a step', () => {
    const l = lessonOf(
      narrate('a', { kind: 'row', index: 0 }),
      narrate('b'),
      narrate('c', { kind: 'row', index: 2 }),
    );
    expect(lastRowBefore(l, 1)).toBe(0);
    expect(lastRowBefore(l, 2)).toBe(2);
  });

  it('moves and removes actions', () => {
    const s = narrate('a', { kind: 'power', on: true }, { kind: 'tab', tab: 'checks' });
    expect(moveAction(s, 1, 0).actions.map((a) => a.kind)).toEqual(['tab', 'power']);
    expect(removeAction(s, 0).actions.map((a) => a.kind)).toEqual(['tab']);
  });

  it('toggles highlight ids as one', () => {
    expect(toggleHighlight(['a', 'b'], ['c'])).toEqual(['a', 'b', 'c']);
    expect(toggleHighlight(['a', 'b'], ['a'])).toEqual(['b']);
    expect(toggleHighlight(['a'], ['a', 'c'])).toEqual(['a', 'c']);
    expect(toggleHighlight(['a', 'b', 'c'], ['a', 'c'])).toEqual(['b']);
  });
});

describe('row renumbering', () => {
  it('detects a single insert or delete', () => {
    const inserted = [rows[0]!, { set: [9, 9] }, rows[1]!, rows[2]!];
    expect(rowShift(rows, inserted)).toEqual({ at: 1, delta: 1 });
    expect(rowShift(rows, [rows[0]!, rows[2]!])).toEqual({ at: 1, delta: -1 });
    expect(rowShift(rows, [...rows, { set: [0, 1] }])).toEqual({ at: 3, delta: 1 });
  });

  it('matches rows by value, not identity', () => {
    const copy = rows.map((r) => structuredClone(r));
    expect(rowShift(rows, [{ set: [5, 5] }, ...copy])).toEqual({ at: 0, delta: 1 });
  });

  it('ignores edits and multi-row changes', () => {
    expect(rowShift(rows, rows)).toBeNull();
    expect(rowShift(rows, [rows[0]!, { set: [7, 7] }, rows[2]!])).toBeNull();
    expect(rowShift(rows, [rows[0]!])).toBeNull();
    expect(rowShift(rows, [{ set: [5] }, rows[0]!, rows[1]!, { set: [6] }])).toBeNull();
  });

  const refs = lessonOf(
    narrate('a', { kind: 'row', index: 0 }, { kind: 'row', index: 1 }, { kind: 'row', index: 2 }),
    narrate('b'),
  );
  const indexes = (l: Lesson) => l.steps[0]!.actions.map((a) => a.kind === 'row' && a.index);

  it('leaves inputs actions alone', () => {
    const l = lessonOf(narrate('a', { kind: 'inputs', set: { a: 1 } }, { kind: 'row', index: 2 }));
    const out = renumberRows(l, { at: 0, delta: 1 });
    expect(out.steps[0]!.actions).toEqual([
      { kind: 'inputs', set: { a: 1 } },
      { kind: 'row', index: 3 },
    ]);
  });

  it('shifts references at or after an insert', () => {
    expect(indexes(renumberRows(refs, { at: 1, delta: 1 }))).toEqual([0, 2, 3]);
  });

  it('shifts references after a delete; the deleted row keeps its index', () => {
    expect(indexes(renumberRows(refs, { at: 1, delta: -1 }))).toEqual([0, 1, 1]);
  });

  it('returns the same lesson and steps when nothing moves', () => {
    expect(renumberRows(refs, { at: 3, delta: 1 })).toBe(refs);
    const moved = renumberRows(refs, { at: 0, delta: 1 });
    expect(moved.steps[1]).toBe(refs.steps[1]);
  });
});

describe('play warning', () => {
  it('lists each flagged step once, 1-based', () => {
    const flagged = flaggedSteps([
      { kind: 'highlight-empty', step: 4 },
      { kind: 'row-past-end', step: 1, index: 8 },
      { kind: 'nothing-to-reveal', step: 4 },
    ]);
    expect(flagged).toEqual([2, 5]);
    expect(playWarningText(flagged)).toBe(
      'Playing with 2 flagged steps (2, 5): a missing row is skipped and announced as missing',
    );
    expect(playWarningText([3])).toContain('1 flagged step (3)');
  });
});

describe('step fields', () => {
  const base: LessonStep = { kind: 'predict', prose: 'q', actions: [] };

  it('sets a headline or notes and drops the key when emptied', () => {
    const set = withStepText(base, 'headline', 'Watch Y');
    expect(set.headline).toBe('Watch Y');
    expect(withStepText(set, 'headline', '')).toEqual(base);
    expect(withStepText(base, 'notes', 'a ')).toEqual({ ...base, notes: 'a ' });
  });

  it('stores Panel as no placement, keeps a callout part', () => {
    expect(withNarration({ ...base, narr: { at: 'caption' } }, 'panel')).toEqual(base);
    expect(withNarration(base, 'caption').narr).toEqual({ at: 'caption' });
    expect(withNarration(base, 'callout', 'g1').narr).toEqual({ at: 'callout', part: 'g1' });
    expect(withNarration(base, 'callout').narr).toEqual({ at: 'callout' });
  });

  it('reveal freely only on a predict step, off removes it', () => {
    expect(withRevealFreely(base, true).revealFreely).toBe(true);
    expect(withRevealFreely({ ...base, revealFreely: true }, false)).toEqual(base);
    expect(withRevealFreely({ ...base, kind: 'narrate' }, true).revealFreely).toBeUndefined();
  });
});
