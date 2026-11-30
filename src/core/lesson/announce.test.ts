import { describe, expect, it } from 'vitest';
import type { BoardSequence, LessonAction, LessonStep } from '../model/types';
import { announceStep, pulseSkippedText, rowMissingText, rowWhileOffText } from './announce';

const sequence: BoardSequence = {
  inputs: ['a'],
  expect: [],
  rows: [{ set: [0] }, { set: [1], note: '7 + 1 overflows' }],
  advance: { mode: 'key' },
  hideExpected: true,
};
const step = (kind: LessonStep['kind'], ...actions: LessonAction[]): LessonStep => ({
  kind,
  prose: '',
  actions,
});

describe('announceStep', () => {
  it('lists every action but the tab, in action order', () => {
    const lines = announceStep(
      step(
        'narrate',
        { kind: 'power', on: true },
        { kind: 'tab', tab: 'checks' },
        { kind: 'timing', mode: 'datasheet' },
        { kind: 'highlight', components: ['a', 'b', 'c'] },
        { kind: 'row', index: 0 },
        { kind: 'timing', mode: 'ideal' },
        { kind: 'highlight', components: ['a'] },
        { kind: 'power', on: false },
      ),
      sequence,
    );
    expect(lines).toEqual([
      'Powers on',
      'Switches to datasheet timing (restarts the sim)',
      'Highlights 3 parts',
      'Applies sequence row 1',
      'Switches to ideal timing (restarts the sim)',
      'Highlights 1 part',
      'Powers off',
    ]);
  });

  it("adds the row's note", () => {
    expect(announceStep(step('answer', { kind: 'row', index: 1 }), sequence)).toEqual([
      'Applies sequence row 2: 7 + 1 overflows',
    ]);
  });

  it('works without a sequence or with a row past its end', () => {
    expect(announceStep(step('narrate', { kind: 'row', index: 1 }))).toEqual([
      'Applies sequence row 2',
    ]);
    expect(announceStep(step('narrate', { kind: 'row', index: 5 }), sequence)).toEqual([
      'Applies sequence row 6',
    ]);
  });

  it('announces a pulse by name', () => {
    const pulse: LessonAction = { kind: 'pulse', clock: 'clk' };
    expect(announceStep(step('answer', pulse), undefined, (id) => id.toUpperCase())).toEqual([
      'Clocks CLK once',
    ]);
  });

  it('announces inputs in binary at a known width over one bit, else in decimal', () => {
    const widths = new Map([
      ['a', 4],
      ['s', 1],
    ]);
    const set: LessonAction = { kind: 'inputs', set: { a: 3, s: 1, q: 5 } };
    expect(announceStep(step('narrate', set), undefined, (id) => id.toUpperCase(), widths)).toEqual(
      ['Sets A to 0011, S to 1, Q to 5'],
    );
    expect(announceStep(step('narrate', set))).toEqual(['Sets a to 3, s to 1, q to 5']);
  });

  it('says nothing for an inputs action that sets nothing', () => {
    expect(announceStep(step('narrate', { kind: 'inputs', set: {} }))).toEqual([]);
  });

  it('counts gate delays', () => {
    expect(announceStep(step('narrate', { kind: 'gate', n: 1 }, { kind: 'gate', n: 2 }))).toEqual([
      'Steps 1 gate delay',
      'Steps 2 gate delays',
    ]);
  });

  it('is empty for a step with only a tab', () => {
    expect(announceStep(step('narrate', { kind: 'tab', tab: 'sequence' }))).toEqual([]);
  });
});

describe('rowMissingText', () => {
  it('numbers the row from 1', () => {
    expect(rowMissingText(8)).toBe('Row 9 is missing from the sequence: skipped');
  });
});

describe('rowWhileOffText', () => {
  it('numbers the row from 1', () => {
    expect(rowWhileOffText(0)).toBe('Row 1 skipped: the board is off');
  });
});

describe('pulseSkippedText', () => {
  it('says why', () => {
    expect(pulseSkippedText('clk', 'off')).toBe('Clock pulse skipped: the board is off');
    expect(pulseSkippedText('u1', 'missing')).toBe(
      'Clock pulse skipped: u1 is not a clock on this board',
    );
  });
});
