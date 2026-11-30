import { beforeEach, describe, expect, it } from 'vitest';
import { EXAMPLES } from '../../../examples';
import { BUILTIN_LESSONS } from '../../../examples/lessons';
import type { Lesson, LessonStep } from '../../../core/model/types';
import { useCircuitStore } from '../../workbench-circuit/circuitStore';
import { showStepOnBoard, useLessonStore } from '../lessonStore';
import { firstChanged, stepSignature, StepFrames, walkLesson } from './stepFrames';

const cs = () => useCircuitStore.getState();

function load(boardId: string | undefined): void {
  const example = EXAMPLES.find((e) => e.id === boardId)!;
  if (example.chips?.length) cs().loadChipDefs(structuredClone(example.chips));
  cs().loadBoard(structuredClone(example.board));
}

/** Every wired pin, read raw: what the canvas colours wires and lamps from. */
function pinsOf(): { component: string; pin: string }[] {
  const out = new Map<string, { component: string; pin: string }>();
  for (const w of cs().board.wires)
    for (const end of [w.a, w.b])
      if (end.kind === 'pin') out.set(`${end.component}|${end.pin}`, end);
  return [...out.values()];
}

beforeEach(() => useLessonStore.getState().close());

function expectFramesMatchReplay(lesson: Lesson): void {
  load(lesson.board);
  const frames = [...walkLesson(cs().board, cs().chipLib, lesson)];
  expect(frames).toHaveLength(lesson.steps.length);
  const pins = pinsOf();
  frames.forEach((frame, k) => {
    showStepOnBoard(lesson, k);
    expect(frame.signals === null, `step ${k + 1} powered`).toBe(!cs().powered);
    if (!frame.signals) return;
    for (const { component, pin } of pins)
      expect(
        frame.signals.pinRawValue(component, pin),
        `step ${k + 1} ${component}.${pin}`,
      ).toEqual(cs().pinRawValue(component, pin));
    for (const c of cs().board.components) {
      if (c.kind === 'spdt') expect(frame.signals.throwOf(c.id)).toBe(cs().spdtThrow(c.id));
      if (c.kind === 'button') expect(frame.signals.heldOf(c.id)).toBe(cs().buttonHeld(c.id));
    }
  });
}

describe('walkLesson', () => {
  // Thumbnails are only worth showing if they are what Play shows at that step.
  it.each(BUILTIN_LESSONS.map((l) => [l.id, l] as const))(
    '%s: every frame matches the live replay of that step',
    (_id, lesson: Lesson) => expectFramesMatchReplay(lesson),
  );

  it('a Gate step draws mid-propagation, and the step after it settled', () => {
    const flags = BUILTIN_LESSONS.find((l) => l.id === 'alu-flags')!;
    const steps: LessonStep[] = [
      narrate('on', true),
      {
        kind: 'narrate',
        prose: 'one gate delay',
        actions: [
          { kind: 'inputs', set: { a: 7, b: 1 } },
          { kind: 'gate', n: 1 },
        ],
      },
      narrate('settled'),
    ];
    const lesson = { ...flags, steps };
    expectFramesMatchReplay(lesson);
    const [, mid, settled] = [...walkLesson(cs().board, cs().chipLib, lesson)];
    expect(mid!.signals!.pinRawValue('vf', 'a')).not.toEqual(
      settled!.signals!.pinRawValue('vf', 'a'),
    );
  });

  it('never moves the live board', () => {
    const lesson = BUILTIN_LESSONS.find((l) => l.id === 'bus-computer-program')!;
    load(lesson.board);
    const before = { powered: cs().powered, rev: cs().rev, error: cs().error };
    expect([...walkLesson(cs().board, cs().chipLib, lesson)]).toHaveLength(lesson.steps.length);
    expect({ powered: cs().powered, rev: cs().rev, error: cs().error }).toEqual(before);
  });
});

const narrate = (prose: string, on?: boolean): LessonStep => ({
  kind: 'narrate',
  prose,
  actions: on === undefined ? [] : [{ kind: 'power', on }],
});

describe('stepSignature', () => {
  it('ignores what does not touch the board', () => {
    const a = narrate('one', true);
    expect(stepSignature({ ...a, prose: 'two', headline: 'h', notes: 'n' })).toBe(stepSignature(a));
    expect(
      stepSignature({ ...a, actions: [...a.actions, { kind: 'highlight', components: ['x'] }] }),
    ).toBe(stepSignature(a));
  });

  it('changes with a board action', () => {
    expect(stepSignature(narrate('a', true))).not.toBe(stepSignature(narrate('a', false)));
  });
});

describe('firstChanged', () => {
  it('finds the first differing step, or the shorter length', () => {
    expect(firstChanged(['a', 'b', 'c'], ['a', 'x', 'c'])).toBe(1);
    expect(firstChanged(['a', 'b'], ['a', 'b', 'c'])).toBe(2);
    expect(firstChanged(['a', 'b'], ['a', 'b'])).toBe(2);
  });
});

describe('StepFrames', () => {
  const lesson = BUILTIN_LESSONS.find((l) => l.id === 'basic-gates')!;

  it('keeps its frames when only text changes', () => {
    load(lesson.board);
    const frames = new StepFrames();
    frames.update(cs().board, cs().chipLib, lesson);
    frames.flush();
    const first = frames.frame(0);
    expect(first).toBeDefined();
    const edited = { ...lesson, steps: lesson.steps.map((s) => ({ ...s, prose: `${s.prose}!` })) };
    frames.update(cs().board, cs().chipLib, edited);
    expect(frames.frame(0)).toBe(first);
    frames.dispose();
  });

  it('drops frames from the first step whose board actions changed', () => {
    load(lesson.board);
    const frames = new StepFrames();
    frames.update(cs().board, cs().chipLib, lesson);
    frames.flush();
    const kept = frames.frame(0);
    const steps = lesson.steps.map((s, i) =>
      i === 2 ? { ...s, actions: [...s.actions, { kind: 'power' as const, on: false }] } : s,
    );
    frames.update(cs().board, cs().chipLib, { ...lesson, steps });
    expect(frames.frame(0)).toBe(kept);
    expect(frames.frame(2)).toBeUndefined();
    frames.flush();
    expect(frames.frame(2)?.signals).toBeNull();
    frames.dispose();
  });

  it('walks again after a dispose, as a remount does', () => {
    load(lesson.board);
    const frames = new StepFrames();
    frames.update(cs().board, cs().chipLib, lesson);
    frames.flush();
    frames.dispose();
    frames.update(cs().board, cs().chipLib, lesson);
    frames.flush();
    expect(frames.frame(0)).toBeDefined();
    frames.dispose();
  });

  it('keeps every frame and walks nothing when the last step goes', () => {
    load(lesson.board);
    const frames = new StepFrames();
    frames.update(cs().board, cs().chipLib, lesson);
    frames.flush();
    const kept = frames.frame(0);
    frames.update(cs().board, cs().chipLib, { ...lesson, steps: lesson.steps.slice(0, -1) });
    expect(frames.frame(0)).toBe(kept);
    expect(frames.frame(lesson.steps.length - 1)).toBeUndefined();
    frames.dispose();
  });

  it('starts over for another board', () => {
    load(lesson.board);
    const frames = new StepFrames();
    frames.update(cs().board, cs().chipLib, lesson);
    frames.flush();
    frames.update(structuredClone(cs().board), cs().chipLib, lesson);
    expect(frames.frame(0)).toBeUndefined();
    frames.dispose();
  });
});
