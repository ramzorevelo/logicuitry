import { describe, expect, it } from 'vitest';
import type { Lesson, LessonStep } from '../model/types';
import { AUTOPLAY_MIN_SECONDS, autoplayMove, autoplaySeconds, wordCount } from './autoplay';

const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
const narrate = (prose: string, extra: Partial<LessonStep> = {}): LessonStep => ({
  kind: 'narrate',
  prose,
  actions: [],
  ...extra,
});
const predict = (extra: Partial<LessonStep> = {}): LessonStep => ({
  kind: 'predict',
  prose: words(28),
  actions: [],
  choices: [{ text: 'Yes', right: true }, { text: 'No' }],
  ...extra,
});
const answer = (extra: Partial<LessonStep> = {}): LessonStep => ({
  kind: 'answer',
  prose: words(56),
  actions: [],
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

describe('wordCount', () => {
  it('counts words, not markdown marks', () => {
    expect(wordCount('The **overflow** flag `V` is set.')).toBe(6);
    expect(wordCount('  ** -- **  ')).toBe(0);
  });
});

describe('autoplaySeconds', () => {
  it('reads at 280 words a minute', () => {
    expect(autoplaySeconds(narrate(words(140)))).toBe(30);
  });

  it('never drops below the floor', () => {
    expect(autoplaySeconds(narrate('Hi.'))).toBe(AUTOPLAY_MIN_SECONDS);
  });

  it('adds time to look at the board when the step changes it', () => {
    const plain = narrate(words(70));
    const withAction = (a: LessonStep['actions'][number]) => narrate(words(70), { actions: [a] });
    expect(autoplaySeconds(plain)).toBe(15);
    expect(autoplaySeconds(withAction({ kind: 'row', index: 0, set: [1] }))).toBe(17);
    expect(autoplaySeconds(withAction({ kind: 'inputs', set: { a: 1 } }))).toBe(17);
    expect(autoplaySeconds(withAction({ kind: 'gate', n: 1 }))).toBe(17);
    expect(autoplaySeconds(withAction({ kind: 'highlight', components: ['a'] }))).toBe(15);
    expect(autoplaySeconds(withAction({ kind: 'tab', tab: 'checks' }))).toBe(15);
  });

  it('reads the question and its choices on a predict step', () => {
    // 28 + 2 choice words -> 6.4 s.
    expect(autoplaySeconds(predict())).toBe(6);
  });

  it("reads an answer's own prose, plus the right choice when given its predict", () => {
    const a = answer({ actions: [{ kind: 'row', index: 1, set: [1] }] });
    // 56 words -> 12 s, plus the board.
    expect(autoplaySeconds(a)).toBe(14);
    const long = predict({ choices: [{ text: words(14), right: true }] });
    // 14 + 56 words -> 15 s, plus the board.
    expect(autoplaySeconds(a, 0, long)).toBe(17);
  });

  it('counts the headline', () => {
    expect(autoplaySeconds(narrate(words(70), { headline: words(70) }))).toBe(30);
  });

  it('an authored time beats reading time, and a pace beats both', () => {
    const step = narrate(words(140), { seconds: 9 });
    expect(autoplaySeconds(step)).toBe(9);
    expect(autoplaySeconds(step, 5)).toBe(5);
  });
});

describe('autoplayMove', () => {
  const lesson = lessonOf(narrate('a'), predict(), answer(), narrate('c'), predict(), answer());

  it('moves on from a narrate or answer step', () => {
    expect(autoplayMove(lesson, 0, true)).toBe('next');
    expect(autoplayMove(lesson, 2, true)).toBe('next');
  });

  it('holds on a question only when told to wait', () => {
    expect(autoplayMove(lesson, 1, false)).toBe('next');
    expect(autoplayMove(lesson, 1, true)).toBe('hold');
  });

  it('ends after the last step', () => {
    expect(autoplayMove(lesson, 5, false)).toBe('end');
    expect(autoplayMove(lesson, 9, false)).toBe('end');
    expect(autoplayMove(lessonOf(narrate('x')), 0, true)).toBe('end');
  });
});
