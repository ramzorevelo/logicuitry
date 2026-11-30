import { describe, expect, it } from 'vitest';
import type { BoardSequence, Lesson, LessonAction, LessonStep } from '../model/types';
import type { LessonBoardView } from './plan';
import { touchIndex } from './touch';

const sequence: BoardSequence = {
  inputs: ['a', 'b', 'f'],
  expect: ['y'],
  rows: [{ set: [3, 2, 0] }, { set: [7, 1, 0] }, { set: [7, 1, 2] }],
  advance: { mode: 'key' },
  hideExpected: true,
};
const board: LessonBoardView = { componentIds: new Set(['a', 'b', 'f', 'y', 'flags']), sequence };
const row = (index: number): LessonAction => ({ kind: 'row', index });
const inputs = (set: Record<string, number>): LessonAction => ({ kind: 'inputs', set });
const step = (extra: Partial<LessonStep>, ...actions: LessonAction[]): LessonStep => ({
  kind: 'narrate',
  prose: '',
  actions,
  ...extra,
});
const lessonOf = (...steps: LessonStep[]): Lesson => ({
  format: 'lcir.lesson',
  formatVersion: 6,
  id: 'l',
  title: 'L',
  workbench: 'circuit',
  steps,
});
const inputParts = (l: Lesson, k: number) =>
  touchIndex(l, board)
    .byStep[k]!.filter((t) => t.reasons.includes('input'))
    .map((t) => t.part);

describe('touchIndex', () => {
  const lesson = lessonOf(
    step({}, row(0)),
    step({}, row(1), { kind: 'highlight', components: ['flags', 'a'] }),
    step(
      {
        narr: { at: 'callout', part: 'flags' },
        annots: [{ kind: 'callout', id: 'n1', part: 'y', text: '', offset: { x: 0, y: 0 } }],
      },
      row(2),
    ),
    step({ narr: { at: 'caption', part: 'y' } }),
  );
  const index = touchIndex(lesson, board);

  it('the first row touches every input; later rows only the ones they move', () => {
    expect(index.byStep[0]).toEqual([
      { part: 'a', reasons: ['input'] },
      { part: 'b', reasons: ['input'] },
      { part: 'f', reasons: ['input'] },
    ]);
    expect(index.byStep[2]!.filter((t) => t.reasons.includes('input'))).toEqual([
      { part: 'f', reasons: ['input'] },
    ]);
  });

  it('merges reasons per part and records highlights, callouts and narration callouts', () => {
    expect(index.byStep[1]).toEqual([
      { part: 'a', reasons: ['input', 'highlight'] },
      { part: 'b', reasons: ['input'] },
      { part: 'flags', reasons: ['highlight'] },
    ]);
    expect(index.byStep[2]).toEqual([
      { part: 'f', reasons: ['input'] },
      { part: 'y', reasons: ['callout'] },
      { part: 'flags', reasons: ['narration'] },
    ]);
  });

  it('a narration part counts only when it shows as a callout', () => {
    expect(index.byStep[3]).toEqual([]);
  });

  it('maps each part to the steps touching it, ascending, and leaves untouched parts out', () => {
    expect(index.byPart.get('a')).toEqual([0, 1]);
    expect(index.byPart.get('flags')).toEqual([1, 2]);
    expect(index.byPart.get('f')).toEqual([0, 2]);
    expect(index.byPart.has('nobody')).toBe(false);
  });

  it('a row past the end, or a board with no sequence, touches nothing', () => {
    const l = lessonOf(step({}, row(9)));
    expect(touchIndex(l, board).byStep[0]).toEqual([]);
    expect(touchIndex(lessonOf(step({}, row(0))), { componentIds: new Set() }).byStep[0]).toEqual(
      [],
    );
  });
});

describe('touchIndex with inputs actions', () => {
  it('an inputs action after a row touches only the inputs it moves', () => {
    const l = lessonOf(step({}, row(0)), step({}, inputs({ a: 3, b: 1, f: 0 })));
    // Row 0 left a=3, b=2, f=0: only b moves.
    expect(inputParts(l, 1)).toEqual(['b']);
  });

  it('a row after an inputs action, in the same step, compares with what it set', () => {
    const l = lessonOf(step({}, inputs({ a: 7 }), row(1)), step({}, inputs({ a: 7, f: 2 })));
    expect(inputParts(l, 0)).toEqual(['a', 'b', 'f']);
    expect(inputParts(l, 1)).toEqual(['f']);
  });

  it('works on a board with no sequence', () => {
    const l = lessonOf(step({}, inputs({ a: 1 })), step({}, inputs({ a: 1 })));
    const bare = touchIndex(l, { componentIds: new Set(['a']) });
    expect(bare.byStep[0]).toEqual([{ part: 'a', reasons: ['input'] }]);
    expect(bare.byStep[1]).toEqual([]);
  });
});
