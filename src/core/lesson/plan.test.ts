import { describe, expect, it } from 'vitest';
import type { Lesson, LessonAction, LessonStep } from '../model/types';
import {
  advanceOps,
  lessonBoardViewOf,
  ownOpCount,
  replayPlan,
  stepEntryOps,
  stepHighlight,
  stepOps,
  stepTab,
} from './plan';

const narrate = (...actions: LessonAction[]): LessonStep => ({
  kind: 'narrate',
  prose: '',
  actions,
});
const predict = (...actions: LessonAction[]): LessonStep => ({
  kind: 'predict',
  prose: '?',
  actions,
});
const answer = (...actions: LessonAction[]): LessonStep => ({
  kind: 'answer',
  prose: 'yes',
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

const row = (index: number): LessonAction => ({ kind: 'row', index });
const inputs = (set: Record<string, number>): LessonAction => ({ kind: 'inputs', set });
const gate = (n: number): LessonAction => ({ kind: 'gate', n });
const power = (on: boolean): LessonAction => ({ kind: 'power', on });
const pulse: LessonAction = { kind: 'pulse', clock: 'clk' };
const highlight = (...components: string[]): LessonAction => ({ kind: 'highlight', components });

describe('stepOps', () => {
  it('keeps action order and drops highlight and tab', () => {
    const step = narrate(
      { kind: 'timing', mode: 'datasheet' },
      highlight('a'),
      power(true),
      { kind: 'tab', tab: 'waveform' },
      row(3),
      pulse,
    );
    expect(stepOps(step)).toEqual([
      { op: 'timing', mode: 'datasheet' },
      { op: 'power', on: true },
      { op: 'row', index: 3, settle: true },
      { op: 'pulse', clock: 'clk' },
    ]);
  });

  it('leaves rows and inputs before a gate unsettled, and settles the ones after', () => {
    const step = narrate(row(0), inputs({ a: 1 }), gate(2), inputs({ b: 0 }), row(1));
    expect(stepOps(step)).toEqual([
      { op: 'row', index: 0, settle: false },
      { op: 'inputs', set: { a: 1 }, settle: false },
      { op: 'gate', n: 2 },
      { op: 'inputs', set: { b: 0 }, settle: true },
      { op: 'row', index: 1, settle: true },
    ]);
  });

  it('counts the last gate when there are several', () => {
    const ops = stepOps(narrate(inputs({ a: 1 }), gate(1), inputs({ a: 0 }), gate(1)));
    expect(ops.filter((o) => o.op === 'inputs').map((o) => 'settle' in o && o.settle)).toEqual([
      false,
      false,
    ]);
  });

  it('copies the inputs set rather than sharing it', () => {
    const action = inputs({ a: 1 });
    const [op] = stepOps(narrate(action));
    expect(op).toEqual({ op: 'inputs', set: { a: 1 }, settle: true });
    expect(op && 'set' in op && op.set).not.toBe((action as { set: object }).set);
  });
});

describe('settle after a gate step', () => {
  const lesson = lessonOf(
    narrate(power(true), inputs({ a: 1 }), gate(1)),
    narrate(row(0)),
    narrate(row(1)),
  );

  it('starts the step after a gate step with a settle', () => {
    expect(stepEntryOps(lesson, 1)).toEqual([
      { op: 'settle' },
      { op: 'row', index: 0, settle: true },
    ]);
    expect(stepEntryOps(lesson, 2)).toEqual([{ op: 'row', index: 1, settle: true }]);
    expect(advanceOps(lesson, 0)).toEqual(stepEntryOps(lesson, 1));
  });

  it('replays the settle between the steps, and the gate step itself ends unsettled', () => {
    expect(replayPlan(lesson, 0).ops).toEqual([
      { op: 'power', on: true },
      { op: 'inputs', set: { a: 1 }, settle: false },
      { op: 'gate', n: 1 },
    ]);
    expect(replayPlan(lesson, 1).ops).toEqual([
      { op: 'power', on: true },
      { op: 'inputs', set: { a: 1 }, settle: false },
      { op: 'gate', n: 1 },
      { op: 'settle' },
      { op: 'row', index: 0, settle: true },
    ]);
  });

  it("counts the settle among step k's own ops", () => {
    expect(ownOpCount(lesson, 0)).toBe(3);
    expect(ownOpCount(lesson, 1)).toBe(2);
    expect(ownOpCount(lesson, 2)).toBe(1);
    expect(ownOpCount(lesson, 9)).toBe(0);
  });
});

describe('stepHighlight', () => {
  it('unions every highlight action of the step', () => {
    expect(stepHighlight(narrate(highlight('a', 'b'), highlight('b', 'c')))).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(stepHighlight(narrate())).toEqual([]);
  });
});

describe('replayPlan', () => {
  const lesson = lessonOf(
    narrate(power(true), highlight('a'), { kind: 'tab', tab: 'waveform' }),
    predict({ kind: 'timing', mode: 'datasheet' }),
    answer(row(0), row(1)),
    narrate(power(false), row(2), highlight('b')),
    narrate({ kind: 'tab', tab: 'sequence' }),
  );

  it('opens the first step on its own ops from the lesson start', () => {
    expect(replayPlan(lesson, 0)).toEqual({
      ops: [{ op: 'power', on: true }],
      highlight: ['a'],
      tab: 'waveform',
      dock: 'waveform',
    });
  });

  it('replays every step through k in order, the answer step included', () => {
    expect(replayPlan(lesson, 1).ops).toEqual([
      { op: 'power', on: true },
      { op: 'timing', mode: 'datasheet' },
    ]);
    expect(replayPlan(lesson, 3).ops).toEqual([
      { op: 'power', on: true },
      { op: 'timing', mode: 'datasheet' },
      { op: 'row', index: 0, settle: true },
      { op: 'row', index: 1, settle: true },
      { op: 'power', on: false },
      { op: 'row', index: 2, settle: true },
    ]);
  });

  it("ends on step k's own ops", () => {
    const { ops } = replayPlan(lesson, 2);
    expect(ops.slice(ops.length - ownOpCount(lesson, 2))).toEqual(stepEntryOps(lesson, 2));
  });

  it('never carries a highlight to a later step', () => {
    expect(replayPlan(lesson, 1).highlight).toEqual([]);
    expect(replayPlan(lesson, 3).highlight).toEqual(['b']);
    expect(replayPlan(lesson, 4).highlight).toEqual([]);
  });

  it('carries the last tab opened, and leaves it undefined before any', () => {
    expect(replayPlan(lesson, 3).tab).toBe('waveform');
    expect(replayPlan(lesson, 4).tab).toBe('sequence');
    expect(replayPlan(lessonOf(narrate(), narrate()), 1).tab).toBeUndefined();
  });

  it('keeps the dock tab an earlier step opened when a later one asks for Analyze', () => {
    const analyze = lessonOf(
      narrate({ kind: 'tab', tab: 'waveform' }),
      narrate({ kind: 'tab', tab: 'analyze' }),
      narrate({ kind: 'tab', tab: 'checks' }, { kind: 'tab', tab: 'analyze' }),
    );
    expect(replayPlan(analyze, 1)).toMatchObject({ tab: 'analyze', dock: 'waveform' });
    expect(replayPlan(analyze, 2)).toMatchObject({ tab: 'analyze', dock: 'checks' });
    expect(replayPlan(lessonOf(narrate({ kind: 'tab', tab: 'analyze' })), 0).dock).toBeUndefined();
  });
});

describe('advanceOps', () => {
  const lesson = lessonOf(predict(), answer(row(1)), narrate(power(true), row(2)));

  it("applies the next step's ops: going to an answer is its reveal", () => {
    expect(advanceOps(lesson, 0)).toEqual([{ op: 'row', index: 1, settle: true }]);
    expect(advanceOps(lesson, 1)).toEqual([
      { op: 'power', on: true },
      { op: 'row', index: 2, settle: true },
    ]);
  });

  it('is empty past the last step', () => {
    expect(advanceOps(lesson, 2)).toEqual([]);
  });
});

describe('stepTab', () => {
  it('is the last tab action, or none', () => {
    expect(stepTab(narrate())).toBeUndefined();
    expect(stepTab(narrate({ kind: 'tab', tab: 'checks' }, { kind: 'tab', tab: 'sequence' }))).toBe(
      'sequence',
    );
  });
});

describe('lessonBoardViewOf', () => {
  it('lists toggles, buttons and SPDTs with their widths, and only those', () => {
    const view = lessonBoardViewOf({
      components: [
        { id: 'a', kind: 'toggle', params: { width: 4 } },
        { id: 'b', kind: 'toggle' },
        { id: 'p', kind: 'button' },
        { id: 's', kind: 'spdt' },
        { id: 'clk', kind: 'clock' },
        { id: 'g', kind: 'and' },
      ],
    });
    expect([...view.inputWidths!]).toEqual([
      ['a', 4],
      ['b', 1],
      ['p', 1],
      ['s', 1],
    ]);
    expect([...view.clockIds!]).toEqual(['clk']);
  });
});
